import "server-only";

import { getDb } from "../db";
import { getBillingDay } from "../db/queries/settings";
import { isBankAccountProvider } from "../lib/card-bills";
import { scopeSql } from "../lib/scope";
import { CREDIT_CARD_PAYMENT_PATTERNS } from "../lib/transfers";
import {
  billCycleEnd,
  billingBase,
  parseISODay,
  periodContaining,
  periodRange,
  shiftPeriod,
  toISODay,
} from "@/lib/period";
import { BANK_PROVIDERS } from "@/lib/types";
import type { BillCard, BillCycle, BillCycleDetail, BillStatus, BillsOverview } from "@/lib/bill-types";
import { type InsightRow, loadInsightRows } from "./data";
import { activePlans } from "./plans";
import { addDays, addMonths, daysBetween } from "./math";

/** A card debit lands within a few days of the billing date (see card-bills.ts). */
const BILL_DAYS = 5;
/** Shekel rounding between the card statement and the bank debit. */
const AMOUNT_TOLERANCE = 1;
/** A purchase still pending after this long was never charged; the card company just left it there. */
const PENDING_DAYS = 45;
const PAST_CYCLES = 12;
const FUTURE_CYCLES = 6;

const CARD_PROVIDER_SQL = BANK_PROVIDERS.filter((b) => b.kind === "card")
  .map((b) => `'${b.id}'`)
  .join(", ");

const round2 = (n: number) => Math.round(n * 100) / 100;

/** What one card asks the bank for on one day. */
export interface Statement {
  credentialId: number;
  accountNumber: string;
  label: string | null;
  provider: string;
  /** Local day the card company charges it. */
  date: string;
  /** Positive: money the bank pays. Negative when refunds outweigh purchases. */
  total: number;
  /** The part of it still waiting for the card company's approval. */
  pending: number;
  count: number;
  /** Purchases charged on the day they were made (a debit card), not a monthly bill. */
  immediate: boolean;
  /** The card's last known statement, still taking purchases. */
  open: boolean;
  status: BillStatus;
  debit: { date: string; amount: number } | null;
  /** Bank rows that paid it. */
  debitIds: number[];
}

/**
 * The last day of the billing month a statement belongs to. A purchase the
 * bank is charged for right away is no late bill, so it stays where it is.
 */
export function statementCycle(s: Pick<Statement, "date" | "immediate">, base: number): string {
  const day = s.immediate ? parseISODay(s.date) : null;
  return day ? toISODay(periodContaining(day, base + 1).end) : billCycleEnd(s.date, base);
}

interface CardRow {
  id: number;
  cid: number;
  acc: string;
  label: string | null;
  provider: string;
  made: string;
  charged: string;
  status: "completed" | "pending";
  amount: number;
}

interface Debit {
  id: number;
  day: string;
  amount: number;
  description: string;
  kind: string;
  bill: number | null;
  billAccounts: string | null;
}

const isImmediate = (r: CardRow) => r.status === "completed" && r.charged <= r.made;

const cardKey = (r: { credentialId: number; accountNumber: string }) => `${r.credentialId}|${r.accountNumber}`;

/**
 * Card rows on statements charged on or after `since`, each with the day of
 * its statement. A purchase still pending goes on the card's next one. One
 * the user typed in counts while its bill is ahead; once the bill came
 * without it, it was never on it.
 */
function cardRows(workspaceId: number, today: string, since: string): (CardRow & { bill: string })[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.id, t.credential_id AS cid, t.account_number AS acc, c.label, t.provider, t.status,
              date(t.date, 'localtime') AS made, date(t.processed_date, 'localtime') AS charged,
              t.charged_amount AS amount
       FROM transactions t
       JOIN bank_credentials c ON c.id = t.credential_id
       WHERE t.workspace_id = ? AND t.provider IN (${CARD_PROVIDER_SQL}) AND ${scopeSql("t")}
         AND (t.is_manual = 0 OR date(t.processed_date, 'localtime') > ?)
         AND ((t.status = 'completed' AND date(t.processed_date, 'localtime') >= ?)
           OR (t.status = 'pending' AND date(t.date, 'localtime') >= ?))`
    )
    .all(workspaceId, today, since, addDays(today, -PENDING_DAYS)) as CardRow[];

  const nextBill = new Map<string, string>();
  for (const r of rows) {
    if (r.status !== "completed" || r.charged <= today) continue;
    const k = `${r.cid}|${r.acc}`;
    if (!nextBill.has(k) || r.charged < nextBill.get(k)!) nextBill.set(k, r.charged);
  }
  const lastBill = db.prepare(
    `SELECT MAX(date(processed_date, 'localtime')) FROM transactions
     WHERE workspace_id = ? AND credential_id = ? AND account_number = ? AND status = 'completed'
       AND date(processed_date, 'localtime') > date(date, 'localtime')`
  );
  const nextBillOf = (r: CardRow): string => {
    const k = `${r.cid}|${r.acc}`;
    const known = nextBill.get(k);
    if (known) return known;
    // No statement scheduled yet: the next one on the card's usual billing day.
    const last = lastBill.pluck().get(workspaceId, r.cid, r.acc) as string | null;
    const from = last ?? `${today.slice(0, 7)}-01`;
    let day = from;
    for (let i = 1; i <= 60 && day <= today; i++) day = addMonths(from, i);
    nextBill.set(k, day);
    return day;
  };

  return rows.map((r) => ({ ...r, bill: r.status === "pending" && r.charged <= today ? nextBillOf(r) : r.charged }));
}

/** The purchases on one card's statement. */
export function statementRows(
  workspaceId: number,
  s: { credentialId: number; accountNumber: string; date: string; immediate: boolean },
  now = new Date()
): { id: number; amount: number }[] {
  return cardRows(workspaceId, toISODay(now), s.date)
    .filter((r) => r.cid === s.credentialId && r.acc === s.accountNumber && r.bill === s.date && isImmediate(r) === s.immediate)
    .map((r) => ({ id: r.id, amount: -r.amount }));
}

/** Every card statement charged on or after `since`, with whether the bank was seen paying it. */
export function loadStatements(workspaceId: number, today: string, since: string): Statement[] {
  const found = new Map<string, Statement>();
  for (const r of cardRows(workspaceId, today, since)) {
    const immediate = isImmediate(r);
    const date = r.bill;
    const k = `${r.cid}|${r.acc}|${date}|${immediate}`;
    const s =
      found.get(k) ??
      ({
        credentialId: r.cid,
        accountNumber: r.acc,
        label: r.label?.trim() || null,
        provider: r.provider,
        date,
        total: 0,
        pending: 0,
        count: 0,
        immediate,
        open: false,
        status: "upcoming",
        debit: null,
        debitIds: [],
      } satisfies Statement);
    s.total -= r.amount;
    if (r.status === "pending") s.pending -= r.amount;
    s.count += 1;
    found.set(k, s);
  }
  const statements = [...found.values()].map((s) => ({ ...s, total: round2(s.total) }));
  const latest = new Map<string, string>();
  for (const s of statements) {
    if (s.immediate) continue;
    const k = cardKey(s);
    if (!latest.has(k) || s.date > latest.get(k)!) latest.set(k, s.date);
  }
  for (const s of statements) s.open = !s.immediate && s.date > today && latest.get(cardKey(s)) === s.date;

  matchDebits(workspaceId, statements, today, since);
  return statements.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.credentialId - b.credentialId));
}

/**
 * Finds the bank's payment for each statement already due: the ones matched
 * when the card is linked to its bank first, then by amount, then several
 * cards paid in one debit. When exactly one statement and one card payment
 * are left over around the same days, they belong together and differ.
 */
function matchDebits(workspaceId: number, statements: Statement[], today: string, since: string): void {
  const db = getDb();
  const linked = new Set(
    (
      db
        .prepare(
          "SELECT card_credential_id AS credentialId, card_account_number AS accountNumber FROM card_payment_links WHERE workspace_id = ?"
        )
        .all(workspaceId) as { credentialId: number; accountNumber: string }[]
    ).map(cardKey)
  );
  const bankIds = BANK_PROVIDERS.filter((b) => isBankAccountProvider(b.id)).map((b) => `'${b.id}'`).join(", ");
  const debits = db
    .prepare(
      `SELECT id, date(date, 'localtime') AS day, -charged_amount AS amount, description, kind,
              card_bill_credential_id AS bill, card_bill_accounts AS billAccounts
       FROM transactions
       WHERE workspace_id = ? AND provider IN (${bankIds}) AND charged_amount < 0 AND kind != 'income'
         AND status = 'completed' AND date(date, 'localtime') >= ?`
    )
    .all(workspaceId, addDays(since, -BILL_DAYS)) as Debit[];

  const due = statements.filter((s) => s.date <= today && s.total > 0);
  const near = (d: Debit, day: string) => Math.abs(daysBetween(day, d.day)) <= BILL_DAYS;
  const closest = (list: Debit[], day: string) =>
    list.reduce((a, b) => (Math.abs(daysBetween(day, a.day)) <= Math.abs(daysBetween(day, b.day)) ? a : b));
  const isCardDebit = (d: Debit) => d.kind === "transfer" && CREDIT_CARD_PAYMENT_PATTERNS.some((p) => p.test(d.description));
  const used = new Set<number>();
  const pay = (s: Statement, by: Debit[], amount: number, status: BillStatus = "paid") => {
    s.status = status;
    s.debit = { date: by[0].day, amount: round2(amount) };
    s.debitIds = by.map((d) => d.id);
    by.forEach((d) => used.add(d.id));
  };

  for (const s of due) {
    const mine = debits.filter(
      (d) => d.bill === s.credentialId && (d.billAccounts ?? "").split(",").includes(s.accountNumber) && near(d, s.date)
    );
    if (mine.length === 0) continue;
    // One debit is the whole bill; several are its shekel and foreign parts.
    const whole = mine.filter((d) => Math.abs(d.amount - s.total) <= AMOUNT_TOLERANCE);
    const parts = whole.length > 0 ? [closest(whole, s.date)] : mine;
    pay(s, parts, whole.length > 0 ? parts[0].amount : s.total);
  }
  const free = () => debits.filter((d) => d.bill === null && !used.has(d.id));
  const left = () => due.filter((s) => s.debit === null);
  for (const s of left()) {
    const same = free().filter((d) => Math.abs(d.amount - s.total) <= AMOUNT_TOLERANCE && near(d, s.date));
    // An unlinked card has only the amount to go by, so prefer a debit that names a card.
    const named = same.filter(isCardDebit);
    if (named.length === 0 && (same.length === 0 || s.immediate)) continue;
    const d = closest(named.length > 0 ? named : same, s.date);
    pay(s, [d], d.amount);
  }
  // Purchases charged right away on the billing day itself may be in the same debit.
  for (const s of left()) {
    const sameDay = s.immediate ? undefined : left().find((o) => o.immediate && o.date === s.date && cardKey(o) === cardKey(s));
    if (!sameDay) continue;
    const total = s.total + sameDay.total;
    const same = free().filter((d) => Math.abs(d.amount - total) <= AMOUNT_TOLERANCE && near(d, s.date));
    if (same.length === 0) continue;
    const d = closest(same, s.date);
    pay(s, [d], s.total);
    pay(sameDay, [d], sameDay.total);
  }
  const groups = new Map<string, Statement[]>();
  for (const s of left()) {
    if (s.immediate) continue;
    const k = `${s.credentialId}|${s.date}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const total = g.reduce((sum, s) => sum + s.total, 0);
    const same = free().filter((d) => Math.abs(d.amount - total) <= AMOUNT_TOLERANCE && near(d, g[0].date));
    if (same.length === 0) continue;
    const d = closest(same, g[0].date);
    for (const s of g) pay(s, [d], s.total);
  }
  // The same amount to the shekel isn't there, but there's one card payment and one bill.
  for (const s of left()) {
    if (s.immediate) continue;
    const mates = left().filter((o) => !o.immediate && Math.abs(daysBetween(o.date, s.date)) <= BILL_DAYS);
    const around = free().filter((d) => isCardDebit(d) && near(d, s.date));
    if (mates.length !== 1 || around.length !== 1) continue;
    pay(s, around, around[0].amount, "different");
  }

  const seenPaid = new Set(statements.filter((s) => s.debit !== null).map(cardKey));
  for (const s of statements) {
    if (s.date > today || s.debit !== null) continue;
    // Only a card whose bank is connected can be said to be waiting for its debit.
    const payable = s.total > 0 && (linked.has(cardKey(s)) || seenPaid.has(cardKey(s)));
    s.status = payable && daysBetween(s.date, today) <= BILL_DAYS ? "waiting" : "unknown";
  }
}

/** The billing base bills are grouped by, in any budget period mode. Null when there are no card bills. */
function billsBase(workspaceId: number): { day: number; base: number } | null {
  const day = getBillingDay(workspaceId);
  return day === null ? null : { day, base: billingBase(day) };
}

/** Installments agreed to and not on any statement yet, by the bill they'll be on. */
export function plannedInstallments(rows: InsightRow[], base: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const plan of activePlans(rows)) {
    for (const p of plan.payments) {
      const end = billCycleEnd(p.chargeDay, base);
      out.set(end, round2((out.get(end) ?? 0) + plan.perPayment));
    }
  }
  return out;
}

/** The card bills, one per billing month: past ones, the one now filling up, and what's already set for the next. */
export function buildBills(workspaceId: number, now = new Date()): BillsOverview {
  const today = toISODay(now);
  const billing = billsBase(workspaceId);
  if (!billing) return { billingDay: null, today, cycles: [] };
  const { base } = billing;
  const current = periodContaining(now, base + 1);
  const first = periodRange(shiftPeriod(current, -PAST_CYCLES, base + 1)).from;
  const statements = loadStatements(workspaceId, today, first);
  const planned = plannedInstallments(loadInsightRows(workspaceId, now), base);

  const cycles: BillCycle[] = [];
  for (let i = -PAST_CYCLES; i <= FUTURE_CYCLES; i++) {
    const { from, to } = periodRange(shiftPeriod(current, i, base + 1));
    const mine = statements.filter((s) => statementCycle(s, base) === to);
    const installments = i < 0 ? 0 : (planned.get(to) ?? 0);
    if (mine.length === 0 && installments === 0 && i !== 0) continue;
    const cards = new Map<string, BillCard>();
    for (const s of mine) {
      const k = `${cardKey(s)}|${s.immediate}`;
      const c = cards.get(k);
      if (!c) {
        const { credentialId, accountNumber, label, provider, date, total, count, immediate, status, debit } = s;
        cards.set(k, { credentialId, accountNumber, label, provider, date, total, count, immediate, status, debit });
        continue;
      }
      c.total = round2(c.total + s.total);
      c.count += s.count;
      if (s.date > c.date) c.date = s.date;
      // The part that still needs attention speaks for the card.
      if (STATUS_RANK[s.status] > STATUS_RANK[c.status]) {
        c.status = s.status;
        c.debit = s.debit;
      }
    }
    const list = [...cards.values()].sort((a, b) => Number(a.immediate) - Number(b.immediate) || b.total - a.total);
    cycles.push({
      from,
      to,
      state: i < 0 ? "past" : i === 0 ? "current" : "future",
      total: round2(list.reduce((s, c) => s + c.total, 0)),
      pending: round2(mine.reduce((s, x) => s + x.pending, 0)),
      count: list.reduce((s, c) => s + c.count, 0),
      installments,
      cards: list,
    });
  }
  return { billingDay: billing.day, today, cycles };
}

const STATUS_RANK: Record<BillStatus, number> = { paid: 0, unknown: 1, upcoming: 2, waiting: 3, different: 4 };

const MAX_PURCHASES = 400;

/** What one month's bill is made of. `to` is the billing month's last day. */
export function billDetail(workspaceId: number, to: string, now = new Date()): BillCycleDetail | null {
  const billing = billsBase(workspaceId);
  const end = parseISODay(to);
  if (!billing || !end) return null;
  const db = getDb();
  const { base } = billing;
  const today = toISODay(now);
  const range = periodRange(periodContaining(end, base + 1));
  const ids = cardRows(workspaceId, today, addDays(range.from, -BILL_DAYS))
    .filter((r) => statementCycle({ date: r.bill, immediate: isImmediate(r) }, base) === range.to)
    .map((r) => r.id);
  const where = "t.workspace_id = ? AND t.id IN (SELECT value FROM json_each(?))";
  const args = [workspaceId, JSON.stringify(ids)];
  const categories = db
    .prepare(
      `SELECT c.id AS categoryId, c.name, c.color, c.icon, SUM(r.amount) AS total, COUNT(DISTINCT r.id) AS count FROM (
         SELECT t.id, COALESCE(s.category_id, t.category_id) AS category_id,
                -t.charged_amount * COALESCE(s.amount / (SELECT SUM(x.amount) FROM transaction_splits x WHERE x.transaction_id = t.id), 1.0) AS amount
         FROM transactions t LEFT JOIN transaction_splits s ON s.transaction_id = t.id
         WHERE ${where}
       ) r LEFT JOIN categories c ON c.id = r.category_id
       GROUP BY c.id HAVING ABS(SUM(r.amount)) >= 0.005 ORDER BY total DESC`
    )
    .all(...args) as BillCycleDetail["categories"];
  const purchases = db
    .prepare(
      `SELECT t.id, COALESCE(t.display_name, t.description) AS description, date(t.date, 'localtime') AS day,
              date(t.processed_date, 'localtime') AS chargeDay, -t.charged_amount AS amount, t.status,
              t.credential_id AS credentialId, t.account_number AS accountNumber,
              t.installment_number AS installmentNumber, t.installment_total AS installmentTotal,
              t.category_id AS categoryId, c.name AS categoryName, c.color AS categoryColor
       FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
       WHERE ${where}
       ORDER BY t.date DESC, t.id DESC LIMIT ${MAX_PURCHASES}`
    )
    .all(...args) as BillCycleDetail["purchases"];
  const total = round2(categories.reduce((s, c) => s + c.total, 0));
  return {
    ...range,
    total,
    categories: categories.map((c) => ({ ...c, total: round2(c.total) })),
    purchases,
  };
}
