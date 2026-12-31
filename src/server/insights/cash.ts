import "server-only";

import { getDb } from "../db";
import { getAppSettings, getBillingBase, getPeriodStartDay, getWorkspaceSetting } from "../db/queries/settings";
import { listAccountBalances } from "../db/queries/balances";
import { estimateIlsCharge } from "../lib/fx-estimate";
import { isBankAccountProvider, isCardProvider } from "../lib/card-bills";
import { daysUntil, nextPayday } from "../lib/pace";
import { savedBetween, savingSideSql } from "../lib/asset-value";
import { countedSql } from "../db/queries/counted";
import { scopeSql } from "../lib/scope";
import { CREDIT_CARD_PAYMENT_PATTERNS } from "../lib/transfers";
import { getIncomeTotal, getPeriodTotal } from "../db/queries/transactions";
import { billCycleEnd, periodContaining, periodRange, shiftPeriod, toISODay } from "@/lib/period";
import type { CyclePart } from "@/lib/breakdown-types";
import type { CashAccount, CashCycle, CashEvent, CashLeft, CashStatus, NextIncome } from "@/lib/cash-types";
import { type InsightRow, loadInsightRows } from "./data";
import { buildMerchantKeys } from "./merchant";
import { detectRecurring } from "./recurring";
import type { RecurringSeries } from "@/lib/insights-types";
import { BANK_PROVIDERS } from "@/lib/types";
import { isExpected, projectSeries } from "./plans";
import { loadFeedback } from "./feedback";
import { loadOverrides } from "./overrides";
import { addDays, daysBetween, median } from "./math";
import { loadStatements, plannedInstallments, statementCycle, type Statement } from "./bills";

/** Far enough back to have seen every card's bill paid at least once. */
const STATEMENT_DAYS = 100;
/** A recurring item this many days overdue still counts as coming (a late salary). */
const LATE_DAYS = 10;
/** Banks sync daily, so a balance older than this may be far off. */
const STALE_DAYS = 3;

const ON_CARD_SQL = `t.provider IN (${BANK_PROVIDERS.filter((b) => b.kind === "card")
  .map((b) => `'${b.id}'`)
  .join(", ")})`;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The money side of things, where spending looks at purchase dates: what's
 * in the bank now, what leaves or arrives before the period ends, and what
 * that leaves. Card purchases reach the bank as one statement on the
 * billing day, so a statement whose purchases are already made is known
 * before it's paid.
 */
export function buildCashStatus(workspaceId: number, now = new Date()): CashStatus {
  const db = getDb();
  const today = toISODay(now);
  const period = periodContaining(now, getPeriodStartDay(workspaceId));
  const periodStart = toISODay(period.start);
  const periodEnd = toISODay(period.end);

  const accounts: CashAccount[] = listAccountBalances(workspaceId).map((a) => ({
    ...a,
    stale: !a.manual && now.getTime() - Date.parse(`${a.updatedAt.replace(" ", "T")}Z`) > STALE_DAYS * 86_400_000,
    balanceIls:
      a.currency === "ILS" ? a.balance : (estimateIlsCharge(db, a.currency, a.balance, now.toISOString()) ?? a.balance),
  }));
  const available = round2(accounts.filter((a) => !a.savings).reduce((s, a) => s + a.balanceIls, 0));
  const savings = round2(accounts.filter((a) => a.savings).reduce((s, a) => s + a.balanceIls, 0));
  const asOf = accounts.filter((a) => !a.manual).reduce<string | null>((m, a) => (m === null || a.updatedAt < m ? a.updatedAt : m), null);
  const logins = db
    .prepare(
      `SELECT c.id AS credentialId, c.provider, c.label FROM bank_credentials c WHERE c.workspace_id = ? ORDER BY c.id`
    )
    .all(workspaceId) as { credentialId: number; provider: string; label: string | null }[];
  const banks = logins.filter((c) => isBankAccountProvider(c.provider));
  const hasBank = banks.length > 0;
  const withBalance = new Set(accounts.map((a) => a.credentialId));
  const scoped = scopedLogins(workspaceId);
  const withoutBalance = banks.filter((b) => !withBalance.has(b.credentialId) && scoped.has(b.credentialId));

  const base = getBillingBase(workspaceId);
  const known = loadStatements(workspaceId, today, addDays(today, -STATEMENT_DAYS));
  const statements = unpaidStatements(known, today, base);
  // Card statements just after the period hold purchases already made, and
  // the start of a period is when most of the bank's own items land too.
  const laterEnd = statements.reduce((m, e) => (e.date > m ? e.date : m), periodEnd);
  const series = hasBank ? bankSeries(workspaceId, now, today) : [];
  const all = [...statements, ...bankRecurring(series, today, laterEnd)];
  // When months close on the bill, one pushed past a weekend still closes its month.
  const inPeriod = (e: CashEvent) => (e.billMonth ?? e.date) <= periodEnd;
  const events = all.filter(inPeriod).sort(byDate);
  const later = all.filter((e) => !inPeriod(e)).sort(byDate);
  const cardsDue = round2(-statements.reduce((s, e) => s + e.amount, 0));
  const left =
    accounts.length > 0
      ? buildLeft(workspaceId, accounts, { available, cardsDue, periodStart, today })
      : null;
  const projected = round2(available + events.reduce((s, e) => s + e.amount, 0));
  const cycle =
    base === null
      ? null
      : buildCycle(workspaceId, now, accounts, { base, available, events, statements: known, periodStart, periodEnd, today });

  return {
    hasBank,
    accounts,
    available,
    savings,
    asOf,
    left,
    cycle,
    nextIncome: nextIncomeOf(series, today),
    withoutBalance,
    today,
    periodStart,
    periodEnd,
    events,
    projected,
    later,
    projectedAfterLater: round2(projected + later.reduce((s, e) => s + e.amount, 0)),
  };
}

/** Bank logins the budget scope covers (all of them when there's none). */
function scopedLogins(workspaceId: number): Set<number> {
  return new Set(
    getDb()
      .prepare(
        `SELECT x.credential_id FROM (SELECT id AS credential_id, '' AS account_number FROM bank_credentials WHERE workspace_id = ?) x
         WHERE ${scopeSql("x")}`
      )
      .pluck()
      .all(workspaceId) as number[]
  );
}

/**
 * What's left, and where it came from. The total is worked out from real
 * balances, never by adding up months of history, so a missing old
 * transaction can't throw it off. What was carried in is then what must have
 * been there when the period started: the total, less everything that moved
 * it since.
 *
 * A card bill moves nothing here. Its purchases were taken off the day they
 * were made, and paying them only swaps a debt for the money.
 */
function buildLeft(
  workspaceId: number,
  accounts: CashAccount[],
  at: { available: number; cardsDue: number; periodStart: string; today: string }
): CashLeft {
  const db = getDb();
  const income = round2(getIncomeTotal(workspaceId, at.periodStart, at.today));
  const spent = round2(getPeriodTotal(workspaceId, at.periodStart, at.today));
  const saved = savedBetween(workspaceId, at.periodStart, at.today, scopeSql("t"));
  const carryOver = getAppSettings(workspaceId).carryOver;
  const base = { carryOver, income, spent, saved, cardsDue: at.cardsDue, periodStart: at.periodStart };
  if (!carryOver) return { ...base, left: round2(income - spent - saved), carriedIn: 0, other: 0 };

  let moved = 0;
  for (const m of accountMoves(workspaceId, accounts, at.periodStart, at.today)) if (m.kind !== "card_bill") moved += m.amount;
  // Card purchases count the day they're made, whatever the card's balance.
  const onCards = db
    .prepare(
      `SELECT COALESCE(SUM(t.charged_amount), 0) FROM transactions t
       WHERE t.workspace_id = ? AND date(t.date, 'localtime') BETWEEN ? AND ? AND ${scopeSql("t")} AND ${ON_CARD_SQL}`
    )
    .pluck()
    .get(workspaceId, at.periodStart, at.today) as number;
  moved += onCards;
  const left = round2(at.available - at.cardsDue);
  return {
    ...base,
    left,
    carriedIn: round2(left - moved),
    other: round2(moved - (income - spent - saved)),
  };
}

const byDate = (a: CashEvent, b: CashEvent) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.amount - b.amount);

type MoveKind = CyclePart;

type BalanceKey = Pick<CashAccount, "credentialId" | "accountNumber" | "savings">;

interface Move {
  id: number;
  day: string;
  amount: number;
  kind: MoveKind;
}

/**
 * Everything that moved the money in accounts with a known balance, savings
 * aside, and what it was. Rows of an account without a balance are left out:
 * they never touched the number being explained.
 */
function accountMoves(workspaceId: number, accounts: BalanceKey[], from: string, to: string): Move[] {
  const known = new Set(accounts.filter((a) => !a.savings).map((a) => `${a.credentialId}|${a.accountNumber}`));
  const db = getDb();
  const hasCards =
    db.prepare(`SELECT 1 FROM transactions t WHERE t.workspace_id = ? AND ${ON_CARD_SQL} LIMIT 1`).get(workspaceId) !== undefined;
  const rows = db
    .prepare(
      `SELECT t.id, t.credential_id AS cid, t.account_number AS acc, t.kind, t.description, date(t.date, 'localtime') AS day,
              t.charged_amount AS amount, t.card_bill_credential_id AS bill,
              CASE WHEN ${countedSql("t")} THEN 1 ELSE 0 END AS counted,
              CASE WHEN ${savingSideSql("t")} THEN 1 ELSE 0 END AS saving
       FROM transactions t
       WHERE t.workspace_id = ? AND date(t.date, 'localtime') BETWEEN ? AND ? AND t.status = 'completed'
         AND ${scopeSql("t")} AND NOT ${ON_CARD_SQL}`
    )
    .all(workspaceId, from, to) as {
    id: number;
    cid: number | null;
    acc: string;
    kind: string;
    description: string;
    day: string;
    amount: number;
    bill: number | null;
    counted: number;
    saving: number;
  }[];
  const kindOf = (r: (typeof rows)[number]): MoveKind => {
    if (r.kind === "transfer") {
      const cardBill =
        r.bill !== null || (hasCards && r.amount < 0 && CREDIT_CARD_PAYMENT_PATTERNS.some((p) => p.test(r.description)));
      return cardBill ? "card_bill" : r.saving === 1 ? "saving" : "other";
    }
    if (r.counted !== 1) return "other";
    return r.kind === "income" ? "income" : "spending";
  };
  return rows
    .filter((r) => known.has(`${r.cid}|${r.acc}`))
    .map((r) => ({ id: r.id, day: r.day, amount: r.amount, kind: kindOf(r) }));
}

/** Card statements not yet paid: due after today, or due in the last few days with no bank debit yet. */
function unpaidStatements(statements: Statement[], today: string, base: number | null): CashEvent[] {
  return statements
    .filter((s) => (s.status === "upcoming" || s.status === "waiting") && Math.abs(s.total) >= 0.005)
    .map((s) => ({
      date: s.date,
      kind: "card_bill",
      label: s.label ?? s.provider,
      amount: -s.total,
      estimated: s.open,
      ...(s.date < today ? { late: true } : {}),
      ...(base === null ? {} : { billMonth: statementCycle(s, base) }),
      card: { credentialId: s.credentialId, accountNumber: s.accountNumber, count: s.count, open: s.open, immediate: s.immediate },
    }));
}

/**
 * One billing month as an equation: what was there after the last card bill,
 * what came in and went out, what's still expected, and what will be there
 * after this month's bill. Like `buildLeft`, it starts from the real balance
 * now and works backwards, so old gaps in the history can't throw it off.
 */
function buildCycle(
  workspaceId: number,
  now: Date,
  accounts: CashAccount[],
  at: {
    base: number;
    available: number;
    events: CashEvent[];
    statements: Statement[];
    periodStart: string;
    periodEnd: string;
    today: string;
  }
): CashCycle {
  const sums: Record<MoveKind, number> = { income: 0, spending: 0, saving: 0, card_bill: 0, other: 0 };
  for (const m of cycleMoves(workspaceId, accounts, at)) sums[m.kind] += m.amount;
  const previous = at.events.filter((e) => e.billMonth !== undefined && e.billMonth < at.periodStart);
  const current = at.events.filter((e) => !previous.includes(e));
  const due = (kind: CashEvent["kind"]) => round2(current.filter((e) => e.kind === kind).reduce((s, e) => s + e.amount, 0));
  const lateBill = round2(-previous.reduce((s, e) => s + e.amount, 0));

  const hasBalance = accounts.some((a) => !a.savings);
  const moved = Object.values(sums).reduce((s, n) => s + n, 0);
  const carriedIn = round2(at.available - moved - lateBill);
  const left = round2(at.available - lateBill + current.reduce((s, e) => s + e.amount, 0));
  const cardsPaid = round2(-sums.card_bill);
  const cardsDue = round2(-due("card_bill"));
  const more = moreOnBill(loadInsightRows(workspaceId, now), at);
  return {
    from: at.periodStart,
    to: at.periodEnd,
    hasBalance,
    carriedIn,
    income: round2(sums.income),
    incomeDue: due("income"),
    spent: round2(-sums.spending),
    spentDue: round2(-due("bill")),
    saved: round2(-sums.saving),
    savedDue: round2(-due("saving")),
    cardsPaid,
    cardsDue,
    other: round2(sums.other),
    left,
    lateBill,
    moreInstallments: more.installments,
    morePurchases: more.purchases,
    usualLeft: round2(left - more.installments - (more.purchases ?? 0)),
  };
}

/** What moved the accounts in this billing month, each under the line of the equation it belongs to. */
function cycleMoves(
  workspaceId: number,
  accounts: BalanceKey[],
  at: { base: number; statements: Statement[]; periodStart: string; today: string }
): Move[] {
  const paidIn = new Map<number, string>();
  for (const s of at.statements) for (const id of s.debitIds) paidIn.set(id, statementCycle(s, at.base));
  const out: Move[] = [];
  for (const m of accountMoves(workspaceId, accounts, at.periodStart, at.today)) {
    const bill = paidIn.get(m.id) ?? (m.kind === "card_bill" ? billCycleEnd(m.day, at.base) : null);
    // Last month's bill, charged a few days late: already part of what was carried in.
    if (bill !== null && bill < at.periodStart) continue;
    out.push(bill !== null ? { ...m, kind: "card_bill" } : m);
  }
  return out;
}

/** The rows behind one line of `cycle`, signed as they moved the accounts. */
export function cycleRows(workspaceId: number, kind: MoveKind, now = new Date()): { id: number; amount: number }[] {
  const base = getBillingBase(workspaceId);
  if (base === null) return [];
  const today = toISODay(now);
  const periodStart = toISODay(periodContaining(now, getPeriodStartDay(workspaceId)).start);
  const statements = loadStatements(workspaceId, today, addDays(today, -STATEMENT_DAYS));
  return cycleMoves(workspaceId, listAccountBalances(workspaceId), { base, statements, periodStart, today }).filter(
    (m) => m.kind === kind
  );
}

/**
 * The rows behind `left.other`: each one that moved the money by something
 * else than what this period's income, spending and savings say.
 */
export function leftOtherRows(workspaceId: number, now = new Date()): { id: number; amount: number; moved: boolean }[] {
  const db = getDb();
  const today = toISODay(now);
  const from = toISODay(periodContaining(now, getPeriodStartDay(workspaceId)).start);
  const moved = new Map<number, number>();
  const add = (map: Map<number, number>, id: number, amount: number) => map.set(id, (map.get(id) ?? 0) + amount);
  for (const m of accountMoves(workspaceId, listAccountBalances(workspaceId), from, today)) {
    if (m.kind !== "card_bill") add(moved, m.id, m.amount);
  }
  const amounts = (sql: string) => db.prepare(sql).all(workspaceId, from, today) as { id: number; amount: number }[];
  for (const r of amounts(
    `SELECT t.id, t.charged_amount AS amount FROM transactions t
     WHERE t.workspace_id = ? AND date(t.date, 'localtime') BETWEEN ? AND ? AND ${scopeSql("t")} AND ${ON_CARD_SQL}`
  )) {
    add(moved, r.id, r.amount);
  }
  const said = new Map<number, number>();
  for (const r of amounts(
    `SELECT id, charged_amount AS amount FROM spend_rows
     WHERE workspace_id = ? AND date(date, 'localtime') BETWEEN ? AND ? AND status = 'completed'
       AND kind IN ('income', 'expense') AND ${countedSql()}`
  )) {
    add(said, r.id, r.amount);
  }
  for (const r of amounts(
    `SELECT t.id, t.charged_amount AS amount FROM transactions t
     WHERE t.workspace_id = ? AND date(t.date, 'localtime') BETWEEN ? AND ? AND t.status = 'completed'
       AND ${savingSideSql("t")} AND ${scopeSql("t")}`
  )) {
    add(said, r.id, r.amount);
  }
  return [...new Set([...moved.keys(), ...said.keys()])]
    .map((id) => ({ id, amount: (moved.get(id) ?? 0) - (said.get(id) ?? 0), moved: moved.has(id) }))
    .filter((r) => Math.abs(r.amount) >= 0.005);
}

/** Past months looked at for what usually still joins a bill. */
const PACE_CYCLES = 6;

/**
 * What will probably still join this month's card bill: installments not
 * listed yet, and the purchases that usually come between this point of the
 * month and the bill. One-time purchases say nothing about what's usual.
 */
function moreOnBill(
  rows: InsightRow[],
  at: { base: number; periodEnd: string; today: string }
): { installments: number; purchases: number | null } {
  const installments = plannedInstallments(rows, at.base).get(at.periodEnd) ?? 0;
  const daysLeft = daysBetween(at.today, at.periodEnd);
  if (daysLeft <= 0) return { installments, purchases: 0 };
  const cards = rows.filter((r) => isCardProvider(r.provider));
  const first = cards[0]?.day;
  const period = periodContaining(new Date(`${at.periodEnd}T12:00:00`), at.base + 1);
  const past: number[] = [];
  for (let i = 1; i <= PACE_CYCLES; i++) {
    const p = periodRange(shiftPeriod(period, -i, at.base + 1));
    if (!first || first > p.from) break;
    const after = addDays(p.to, -daysLeft);
    past.push(
      cards
        .filter((r) => r.day > after && r.bookDay >= p.from && r.bookDay <= p.to && !r.isInstallment && !r.oneTime && r.kind !== "transfer")
        .reduce((s, r) => s - r.amount, 0)
    );
  }
  return { installments, purchases: past.length < 2 ? null : Math.max(0, Math.round(median(past))) };
}

type BankSeries = RecurringSeries & { eventKind: "income" | "bill" | "saving" };

/** Recurring bank debits and income (rent, loans, salary, standing orders to savings) that are still expected. */
function bankSeries(workspaceId: number, now: Date, today: string): BankSeries[] {
  const db = getDb();
  // Interest on a savings account isn't money in the bank account.
  const savingsAccounts = new Set(
    db
      .prepare(
        `SELECT b.credential_id || '|' || b.account_number FROM account_balances b
         JOIN bank_credentials c ON c.id = b.credential_id WHERE b.savings = 1`
      )
      .pluck()
      .all() as string[]
  );
  const rows = loadInsightRows(workspaceId, now).filter(
    (r) => isBankAccountProvider(r.provider) && !savingsAccounts.has(`${r.credentialId}|${r.accountNumber}`)
  );
  if (rows.length === 0) return [];
  const feedback = loadFeedback(workspaceId, now);
  const keys = buildMerchantKeys(workspaceId, rows.map((r) => r.description));
  const detect = (list: InsightRow[]) =>
    detectRecurring(list, keys, {
      today,
      historyStart: rows[0].day,
      excluded: feedback.notRecurring,
      overrides: loadOverrides(workspaceId),
    }).filter(isExpected);
  // A standing order to savings isn't spending, but it still leaves the bank.
  const toSavings = new Set(
    db
      .prepare(`SELECT t.id FROM transactions t WHERE t.workspace_id = ? AND t.charged_amount < 0 AND ${savingSideSql("t")}`)
      .pluck()
      .all(workspaceId) as number[]
  );
  const savings = rows.filter((r) => toSavings.has(r.id)).map((r): InsightRow => ({ ...r, kind: "expense" }));
  return [
    ...detect(rows).map((s): BankSeries => ({ ...s, eventKind: s.direction === "income" ? "income" : "bill" })),
    ...detect(savings).map((s): BankSeries => ({ ...s, eventKind: "saving" })),
  ];
}

/**
 * Those series as dated events after today through `until`, plus any due in
 * the last few days that haven't arrived. Balances come from the same sync as
 * the rows, so a missing salary isn't in the balance either.
 */
function bankRecurring(series: BankSeries[], today: string, until: string): CashEvent[] {
  const out: CashEvent[] = [];
  for (const s of series) {
    for (const date of projectSeries(s, until)) {
      if (date < addDays(today, -LATE_DAYS)) continue;
      out.push({
        date,
        kind: s.eventKind,
        label: s.merchant,
        amount: s.direction === "income" ? s.typical : -s.typical,
        estimated: s.variable,
        ...(date <= today ? { late: true } : {}),
      });
    }
  }
  return out;
}

/** The next time the main income (usually the salary) is expected. */
function nextIncomeOf(series: BankSeries[], today: string): NextIncome | null {
  const main = series.filter((s) => s.eventKind === "income").sort((a, b) => b.typical - a.typical)[0];
  if (!main) return null;
  const date = projectSeries(main, addDays(today, 370)).find((d) => d >= addDays(today, -LATE_DAYS));
  return date ? { date, amount: main.typical, label: main.merchant } : null;
}

/** Days until the next salary: seen in the bank rows, else the payday the user set. Null when neither is known. */
export function daysToIncome(workspaceId: number, now = new Date()): number | null {
  const today = toISODay(now);
  const next = nextIncomeOf(bankSeries(workspaceId, now, today), today);
  if (next) return Math.max(0, daysBetween(today, next.date));
  const set = Number(getWorkspaceSetting(workspaceId, "payday_day") ?? "");
  return set >= 1 ? Math.max(0, daysUntil(nextPayday(new Date(now.getFullYear(), now.getMonth(), now.getDate()), set), now)) : null;
}
