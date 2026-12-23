import "server-only";

import { getDb } from "../db";
import { MANUAL_ACCOUNT_NUMBER } from "@/lib/types";
import { toISODay } from "@/lib/period";

/**
 * What a savings or investment account kept by hand is worth. The last value
 * the user gave is the truth for the end of that day; money that moved after
 * it is added on top. Growth is never guessed: it shows up when the user
 * types a new value.
 */
export interface AssetBook {
  value: number;
  /** Deposits less withdrawals, from the start. */
  putIn: number;
  /** The day of the last value given. */
  valueDay: string;
  valueAt(day: string): number;
}

interface Opening {
  openingBalance: number;
  openingPutIn: number | null;
  openingDate: string;
  openingSetAt: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function assetBook(credentialId: number, opening: Opening): AssetBook {
  const db = getDb();
  const today = toISODay(new Date());
  const values = db
    .prepare(
      `SELECT day, value, updated_at AS setAt FROM asset_values
       WHERE credential_id = ? AND account_number = '${MANUAL_ACCOUNT_NUMBER}' AND day >= ? AND day <= ? ORDER BY day`
    )
    .all(credentialId, opening.openingDate, today) as { day: string; value: number; setAt: string | null }[];
  const flows = db
    .prepare(
      `SELECT date(date, 'localtime') AS day, charged_amount AS amount, created_at AS addedAt FROM transactions
       WHERE credential_id = ? AND status = 'completed' AND date(date, 'localtime') <= ?`
    )
    .all(credentialId, today) as { day: string; amount: number; addedAt: string }[];

  const start = { day: opening.openingDate, value: opening.openingBalance, setAt: opening.openingSetAt };
  // A deposit on the same day is already in the figure, unless it was added later.
  const isAfter = (f: { day: string; addedAt: string }, from: { day: string; setAt: string | null }) =>
    f.day > from.day || (f.day === from.day && (!from.setAt || f.addedAt >= from.setAt));
  const since = (from: { day: string; setAt: string | null }, until: string) =>
    flows
      .filter((f) => f.day <= until && isAfter(f, from))
      .reduce((s, f) => s + f.amount, 0);
  const valueAt = (day: string) => {
    if (day < start.day) {
      // Before it was opened here: the opening figure, less deposits made since then that it includes.
      const later = flows.filter((f) => f.day > day && !isAfter(f, start)).reduce((s, f) => s + f.amount, 0);
      return round2(Math.max(0, start.value - later));
    }
    const base = values.filter((v) => v.day <= day).pop() ?? start;
    return round2(base.value + since(base, day));
  };
  return {
    value: valueAt(today),
    putIn: round2((opening.openingPutIn ?? opening.openingBalance) + since(start, today)),
    valueDay: values[values.length - 1]?.day ?? opening.openingDate,
    valueAt,
  };
}

/**
 * SQL condition: this row sits on a savings or investment account, either one
 * kept by hand or a savings account the bank reports.
 */
export function onAssetSql(alias: string): string {
  return `(EXISTS (SELECT 1 FROM manual_accounts xm WHERE xm.credential_id = ${alias}.credential_id AND xm.purpose != 'spending')
    OR EXISTS (SELECT 1 FROM account_balances xb WHERE xb.credential_id = ${alias}.credential_id
      AND xb.account_number = ${alias}.account_number AND xb.savings = 1))`;
}

/**
 * SQL condition: this row is the spending account's side of money moved to
 * savings (negative) or back from it (positive).
 */
export function savingSideSql(alias: string): string {
  return `(${alias}.kind = 'transfer' AND NOT ${onAssetSql(alias)} AND EXISTS (
    SELECT 1 FROM transactions xp
    WHERE (xp.transfer_of = ${alias}.id OR xp.id = ${alias}.transfer_of) AND ${onAssetSql("xp")}))`;
}

/** Net money moved from spending accounts to savings and investments between two local days. */
export function savedBetween(workspaceId: number, from: string, to: string, scope = "1 = 1"): number {
  const row = getDb()
    .prepare(
      `SELECT COALESCE(-SUM(t.charged_amount), 0) AS total FROM transactions t
       WHERE t.workspace_id = ? AND t.status = 'completed' AND date(t.date, 'localtime') BETWEEN ? AND ?
         AND ${savingSideSql("t")} AND ${scope}`
    )
    .get(workspaceId, from, to) as { total: number };
  return round2(row.total);
}
