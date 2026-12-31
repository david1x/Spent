import "server-only";

import { getDb } from "../db";
import { listAccountBalances, type AccountBalanceRow } from "../db/queries/balances";
import { getPeriodStartDay } from "../db/queries/settings";
import { getIncomeTotal } from "../db/queries/transactions";
import { assetBook, onAssetSql, type AssetBook } from "../lib/asset-value";
import { guessType, listAssetSuggestions } from "../lib/asset-links";
import { isCardProvider } from "../lib/card-bills";
import { estimateIlsCharge } from "../lib/fx-estimate";
import { PACE_PERIODS } from "@/lib/assets-types";
import type { Asset, AssetFlow, AssetGoal, AssetPurpose, AssetsPayload, AssetType, NetWorthPoint, SavedMonth } from "@/lib/assets-types";
import { periodContaining, periodRange, shiftPeriod, toISODay } from "@/lib/period";
import { buildCashStatus } from "./cash";
import { addDays, addMonths, daysBetween } from "./math";

/**
 * The savings page: what every savings and investment account is worth, what
 * went in, and how it all adds up with the rest of the user's money.
 */

const MONTHS = 12;
/** An investment value older than this is asked for again. */
export const VALUE_STALE_DAYS = 40;
const SHOWN_FLOWS = 40;
const SHOWN_VALUES = 24;

const round2 = (n: number) => Math.round(n * 100) / 100;
const localDay = (iso: string) => toISODay(new Date(iso));
const keyOf = (a: { credentialId: number; accountNumber: string }) => `${a.credentialId}|${a.accountNumber}`;

interface FlowRow {
  id: number;
  credentialId: number;
  accountNumber: string;
  date: string;
  amount: number;
  description: string;
  otherId: number | null;
  otherManual: number | null;
  otherLabel: string | null;
  otherProvider: string | null;
  /** Between two savings accounts: nothing was saved, it only moved. */
  internal: number;
}

function loadFlows(workspaceId: number, today: string): (FlowRow & { day: string })[] {
  const rows = getDb()
    .prepare(
      `SELECT a.id, a.credential_id AS credentialId, a.account_number AS accountNumber, a.date, a.charged_amount AS amount,
              COALESCE(a.display_name, a.description) AS description,
              p.id AS otherId, p.is_manual AS otherManual, c.label AS otherLabel, c.provider AS otherProvider,
              CASE WHEN p.id IS NOT NULL AND ${onAssetSql("p")} THEN 1 ELSE 0 END AS internal
       FROM transactions a
       LEFT JOIN transactions p ON p.transfer_of = a.id OR p.id = a.transfer_of
       LEFT JOIN bank_credentials c ON c.id = p.credential_id
       WHERE a.workspace_id = ? AND a.is_manual = 1 AND a.status = 'completed' AND ${onAssetSql("a")}
       ORDER BY a.date DESC, a.id DESC`
    )
    .all(workspaceId) as FlowRow[];
  return rows.map((r) => ({ ...r, day: localDay(r.date) })).filter((r) => r.day <= today);
}

/** Not between two savings accounts. */
const isExternal = (f: FlowRow): boolean => !f.internal;

/** The rows behind one month of `saved`. */
export function depositRows(
  workspaceId: number,
  from: string,
  to: string,
  source: "accounts" | "outside" | null,
  now = new Date()
): { id: number; amount: number }[] {
  return loadFlows(workspaceId, toISODay(now)).filter(
    (f) => isExternal(f) && f.day >= from && f.day <= to && (source === null || (f.otherId !== null) === (source === "accounts"))
  );
}

interface OpeningRow {
  credentialId: number;
  purpose: AssetPurpose | "spending";
  type: AssetType | null;
  openingBalance: number;
  openingPutIn: number | null;
  openingDate: string;
  openingSetAt: string | null;
}

function loadOpenings(workspaceId: number): Map<number, OpeningRow> {
  const rows = getDb()
    .prepare(
      `SELECT m.credential_id AS credentialId, m.purpose, m.asset_type AS type, m.opening_balance AS openingBalance,
              m.opening_put_in AS openingPutIn, m.opening_date AS openingDate, m.opening_set_at AS openingSetAt
       FROM manual_accounts m JOIN bank_credentials c ON c.id = m.credential_id WHERE c.workspace_id = ?`
    )
    .all(workspaceId) as OpeningRow[];
  return new Map(rows.map((r) => [r.credentialId, r]));
}

/** Average of the last full periods, counting from the first one with a deposit. */
function pace(
  amounts: { day: string; amount: number }[],
  past: { from: string; to: string }[],
  current: { from: string; to: string }
): { average: number; periods: { from: string; to: string; amount: number }[] } {
  const inside = (p: { from: string; to: string }) => ({
    from: p.from,
    to: p.to,
    amount: round2(amounts.filter((f) => f.day >= p.from && f.day <= p.to).reduce((s, f) => s + f.amount, 0)),
  });
  const all = past.slice(-PACE_PERIODS).map(inside);
  const first = all.findIndex((x) => x.amount !== 0);
  const used = first < 0 ? [inside(current)] : all.slice(first);
  return { average: round2(used.reduce((s, x) => s + x.amount, 0) / used.length), periods: [...used].reverse() };
}

function readGoal(goal: { target: number; targetDay: string | null }, value: number, monthly: number, today: string): AssetGoal {
  const missing = Math.max(0, goal.target - value);
  const monthsLeft = goal.targetDay ? Math.max(1, daysBetween(today, goal.targetDay) / 30.4) : null;
  const neededPerMonth = monthsLeft === null ? null : round2(missing / monthsLeft);
  const months = missing > 0 && monthly > 0 ? Math.ceil(missing / monthly) : null;
  return {
    target: goal.target,
    targetDay: goal.targetDay,
    progress: Math.min(1, Math.max(0, value / goal.target)),
    neededPerMonth,
    // Decades away is not a forecast.
    expectedMonth: months !== null && months <= 360 ? addMonths(`${today.slice(0, 7)}-01`, months) : null,
    onTrack: neededPerMonth === null ? null : missing === 0 || monthly >= neededPerMonth * 0.97,
  };
}

export function buildAssets(workspaceId: number, now = new Date()): AssetsPayload {
  const db = getDb();
  const today = toISODay(now);
  const startDay = getPeriodStartDay(workspaceId);
  const period = periodContaining(now, startDay);
  const spans = Array.from({ length: MONTHS }, (_, i) => periodRange(shiftPeriod(period, i - MONTHS + 1, startDay)));
  const current = spans[MONTHS - 1];
  const past = spans.slice(0, -1);

  const toIls = (a: Pick<AccountBalanceRow, "currency">, amount: number) =>
    a.currency === "ILS" ? amount : (estimateIlsCharge(db, a.currency, amount, now.toISOString()) ?? amount);
  const balances = listAccountBalances(workspaceId);
  const openings = loadOpenings(workspaceId);
  const flows = loadFlows(workspaceId, today);
  const goals = new Map(
    (
      db
        .prepare(
          `SELECT g.credential_id AS credentialId, g.account_number AS accountNumber, g.target, g.target_day AS targetDay
           FROM asset_goals g JOIN bank_credentials c ON c.id = g.credential_id WHERE c.workspace_id = ?`
        )
        .all(workspaceId) as { credentialId: number; accountNumber: string; target: number; targetDay: string | null }[]
    ).map((g) => [keyOf(g), g])
  );
  const valuesOf = db.prepare(
    "SELECT day, value FROM asset_values WHERE credential_id = ? AND account_number = ? ORDER BY day DESC"
  );

  const books = new Map<string, Pick<AssetBook, "valueAt">>();
  const assets: Asset[] = balances
    .filter((b) => b.savings)
    .map((b) => {
      const key = keyOf(b);
      const opening = b.manual ? openings.get(b.credentialId) : undefined;
      const own = flows.filter((f) => keyOf(f) === key);
      const values = (valuesOf.all(b.credentialId, b.accountNumber) as { day: string; value: number }[]).map((v) => ({
        day: v.day,
        value: round2(toIls(b, v.value)),
      }));
      const book = opening ? assetBook(b.credentialId, opening) : null;
      const value = book?.value ?? round2(toIls(b, b.balance));
      books.set(
        key,
        book ?? { valueAt: (day) => values.find((v) => v.day <= day)?.value ?? values[values.length - 1]?.value ?? value }
      );
      const purpose = opening && opening.purpose !== "spending" ? opening.purpose : "savings";
      const putIn = book?.putIn ?? null;
      const gain = putIn === null ? null : round2(value - putIn);
      const { average: monthly, periods: monthlyPeriods } = pace(own, past, current);
      const goal = goals.get(key);
      const valueDay = book?.valueDay ?? localDay(`${b.updatedAt.replace(" ", "T")}Z`);
      return {
        credentialId: b.credentialId,
        accountNumber: b.accountNumber,
        source: b.manual ? "manual" : "bank",
        purpose,
        type: opening?.type ?? guessType(b.label ?? "") ?? "deposit",
        provider: b.provider,
        name: b.label?.trim() ?? "",
        value,
        putIn,
        gain,
        gainRate: gain !== null && putIn !== null && putIn > 0 ? gain / putIn : null,
        valueDay,
        stale: purpose === "investment" && b.manual && daysBetween(valueDay, today) > VALUE_STALE_DAYS,
        openingBalance: opening?.openingBalance ?? 0,
        openingPutIn: opening?.openingPutIn ?? null,
        openingDate: opening?.openingDate ?? null,
        monthly,
        monthlyPeriods,
        goal: goal ? readGoal(goal, value, monthly, today) : null,
        flows: own.slice(0, SHOWN_FLOWS).map(
          (f): AssetFlow => ({
            id: f.id,
            date: f.date,
            amount: f.amount,
            description: f.description,
            accountLabel: f.otherLabel,
            accountProvider: f.otherProvider,
            fromBank: f.otherManual === 0,
          })
        ),
        flowCount: own.length,
        values: values.slice(0, SHOWN_VALUES),
      };
    });

  const external = flows.filter(isExternal);
  const months: SavedMonth[] = spans.map((s) => {
    const rows = external.filter((f) => f.day >= s.from && f.day <= s.to);
    return {
      ...s,
      amount: round2(rows.reduce((sum, f) => sum + f.amount, 0)),
      fromAccounts: round2(rows.filter((f) => f.otherId !== null).reduce((sum, f) => sum + f.amount, 0)),
      current: s === current,
    };
  });
  const firstSaved = months.findIndex((m) => m.amount !== 0);
  const income = round2(getIncomeTotal(workspaceId, current.from, today));
  const thisMonth = months[MONTHS - 1];

  const cash = buildCashStatus(workspaceId, now);
  const cardsDue = cash.left?.cardsDue ?? 0;
  const sumOf = (purpose: AssetPurpose) => round2(assets.filter((a) => a.purpose === purpose).reduce((s, a) => s + a.value, 0));
  const nowPoint: NetWorthPoint = {
    day: today,
    accounts: round2(cash.available - cardsDue),
    savings: sumOf("savings"),
    investments: sumOf("investment"),
  };
  const gains = assets.filter((a) => a.gain !== null);

  return {
    today,
    totals: {
      ...nowPoint,
      netWorth: round2(nowPoint.accounts + nowPoint.savings + nowPoint.investments),
      cardsDue,
      gain: gains.length > 0 ? round2(gains.reduce((s, a) => s + (a.gain ?? 0), 0)) : null,
    },
    saved: {
      months,
      average: firstSaved >= 0 && firstSaved < MONTHS - 1 ? pace(external, past, current).average : null,
      income,
      rate: income > 0 && thisMonth.fromAccounts > 0 ? thisMonth.fromAccounts / income : null,
    },
    history: assets.length > 0 ? history(workspaceId, today, balances, openings, assets, books, nowPoint, toIls) : [],
    assets,
    suggestions: listAssetSuggestions(workspaceId),
  };
}

/**
 * Month ends over the last year. Bank and wallet balances are worked back
 * from today's by undoing every transaction since. A savings account kept by
 * hand is worked back from its opening figure, so adding one doesn't look
 * like the user got richer that day.
 */
function history(
  workspaceId: number,
  today: string,
  balances: AccountBalanceRow[],
  openings: Map<number, OpeningRow>,
  assets: Asset[],
  books: Map<string, Pick<AssetBook, "valueAt">>,
  nowPoint: NetWorthPoint,
  toIls: (a: AccountBalanceRow, amount: number) => number
): NetWorthPoint[] {
  const earliest = addMonths(`${today.slice(0, 7)}-01`, -MONTHS);
  const spending = new Map(balances.filter((b) => !b.savings).map((b) => [keyOf(b), b]));
  const rows = (
    getDb()
      .prepare(
        `SELECT t.credential_id AS credentialId, t.account_number AS accountNumber, t.provider, t.date,
                t.processed_date AS charged, t.charged_amount AS amount, t.is_manual AS manual
         FROM transactions t
         WHERE t.workspace_id = ? AND t.status = 'completed' AND t.credential_id IS NOT NULL AND date(t.date, 'localtime') >= ?`
      )
      .all(workspaceId, earliest) as {
      credentialId: number;
      accountNumber: string;
      provider: string;
      date: string;
      charged: string;
      amount: number;
      manual: number;
    }[]
  ).map((r) => ({ ...r, day: localDay(r.date) }));

  const cards = rows.filter((r) => isCardProvider(r.provider)).map((r) => ({ ...r, chargeDay: localDay(r.charged) }));
  const moves = rows.filter((r) => {
    const account = spending.get(keyOf(r));
    if (!account || account.currency !== "ILS" || r.day > today) return false;
    if (account.manual) return r.day >= (openings.get(r.credentialId)?.openingDate ?? today);
    // Typed in ahead of the bank's own row, which has the same money.
    return r.manual === 0;
  });

  const known = [
    ...moves.map((r) => r.day),
    ...assets.flatMap((a) => [a.openingDate, a.values[a.values.length - 1]?.day, a.flows[a.flows.length - 1] && localDay(a.flows[a.flows.length - 1].date)]),
  ].filter((d): d is string => Boolean(d));
  if (known.length === 0) return [];
  const start = known.reduce((m, d) => (d < m ? d : m));

  const available = [...spending.values()].reduce((s, a) => s + toIls(a, a.balance), 0);
  const points: NetWorthPoint[] = [];
  for (let first = addMonths(earliest, 1); first <= today; first = addMonths(first, 1)) {
    const day = addDays(first, -1);
    if (day < start) continue;
    const since = moves.filter((r) => r.day > day).reduce((s, r) => s + r.amount, 0);
    const due = cards.filter((r) => r.day <= day && r.chargeDay > day).reduce((s, r) => s - r.amount, 0);
    const worth = (purpose: AssetPurpose) =>
      round2(assets.filter((a) => a.purpose === purpose).reduce((s, a) => s + (books.get(keyOf(a))?.valueAt(day) ?? a.value), 0));
    points.push({ day, accounts: round2(available - since - due), savings: worth("savings"), investments: worth("investment") });
  }
  return points.length > 0 ? [...points, nowPoint] : [];
}
