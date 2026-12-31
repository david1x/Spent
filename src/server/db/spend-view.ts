import "server-only";

import type Database from "better-sqlite3";
import { BILLING_BASES_SQL, bookDaySql } from "./book-day";

/**
 * `spend_rows`: the transactions table as spending totals should see it. A
 * row spread over N months (transactions.spread_months) becomes N rows, one
 * per month, each with 1/N of the amount, dated the same day of each month
 * (the last day when a month is shorter). Every other row passes through
 * as is. A row split between categories (transaction_splits) becomes one row
 * per category, each with its share of the amount. Budgets, Home, Over time
 * and category totals read from it; lists of transactions keep reading the
 * real rows. When months close on the card bill, `date` is the day a row
 * counts on (see book-day.ts), not always the day it was made. Count transactions with COUNT(DISTINCT id), not COUNT(*).
 *
 * It is a TEMP view, so it lives on the connection and never in the database
 * file: migrations that rebuild the transactions table can't trip over it, and
 * a backup holds only real data. It is rebuilt from the table's current
 * columns every time migrations run.
 */
export const SPEND_ROWS = "spend_rows";

/** The same rows always dated by the day of purchase, for the "by purchase day" switch on Transactions. */
export const SPEND_ROWS_MADE = "spend_rows_made";

/** Longest spread the app accepts: five years of monthly parts. */
export const MAX_SPREAD_MONTHS = 60;

export function dropSpendView(db: Database.Database): void {
  for (const view of [SPEND_ROWS, SPEND_ROWS_MADE]) db.exec(`DROP VIEW IF EXISTS temp.${view}`);
}

export function createSpendView(db: Database.Database): void {
  const columns = (db.prepare("PRAGMA main.table_info(transactions)").all() as { name: string }[]).map(
    (c) => c.name
  );
  if (!columns.includes("spread_months")) return;
  dropSpendView(db);
  createView(db, SPEND_ROWS, columns, "bb.base");
  createView(db, SPEND_ROWS_MADE, columns, "NULL");
}

function createView(db: Database.Database, name: string, columns: string[], base: string): void {
  // Local day of the payment, then the same day i months later, clamped to
  // the month's length (date(..., '+1 months') would roll Jan 31 into March).
  const local = `(${bookDaySql("t", base)})`;
  const month = `date(${local}, 'start of month', '+' || n.i || ' months')`;
  const monthLength = `CAST(strftime('%d', date(${month}, '+1 month', '-1 day')) AS INTEGER)`;
  const day = `MIN(CAST(strftime('%d', ${local}) AS INTEGER), ${monthLength})`;
  const partDay = `date(${month}, '+' || (${day} - 1) || ' days')`;
  // Back to a UTC timestamp at the payment's time of day, like the real rows,
  // so date(date, 'localtime') in the queries lands on partDay.
  const at = (day: string) => `strftime('%Y-%m-%dT%H:%M:%fZ', ${day} || ' ' || time(t.date, 'localtime'), 'utc')`;
  const partDate = at(partDay);

  const quote = (c: string) => `"${c.replace(/"/g, '""')}"`;
  // Each split is a share of whatever the row's amount is now.
  const share = "COALESCE(s.amount / (SELECT SUM(x.amount) FROM main.transaction_splits x WHERE x.transaction_id = t.id), 1.0)";
  const category = `COALESCE(s.category_id, t.category_id) AS "category_id"`;
  const plain = columns
    .map((c) => {
      if (c === "date") return `CASE WHEN ${base} IS NULL THEN t.date ELSE ${at(local)} END AS "date"`;
      if (c === "category_id") return category;
      if (c === "charged_amount") return `t.charged_amount * ${share} AS "charged_amount"`;
      return `t.${quote(c)}`;
    })
    .join(", ");
  const parted = columns
    .map((c) => {
      if (c === "date") return `${partDate} AS "date"`;
      if (c === "category_id") return category;
      if (c === "charged_amount") return `t.charged_amount * ${share} / t.spread_months AS "charged_amount"`;
      return `t.${quote(c)}`;
    })
    .join(", ");

  db.exec(`
    CREATE TEMP VIEW ${name} AS
    WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${MAX_SPREAD_MONTHS - 1}),
      billing AS (${BILLING_BASES_SQL})
    SELECT ${plain}, 0 AS spread_part
    FROM main.transactions t
    LEFT JOIN main.transaction_splits s ON s.transaction_id = t.id
    LEFT JOIN billing bb ON bb.workspace_id = t.workspace_id
    WHERE t.spread_months IS NULL OR t.spread_months < 2
    UNION ALL
    SELECT ${parted}, n.i AS spread_part
    FROM main.transactions t
    JOIN n ON n.i < t.spread_months
    LEFT JOIN main.transaction_splits s ON s.transaction_id = t.id
    LEFT JOIN billing bb ON bb.workspace_id = t.workspace_id
    WHERE t.spread_months >= 2
  `);
}
