import "server-only";

import { BANK_PROVIDERS } from "@/lib/types";
import { BILL_SLIP_DAYS } from "@/lib/period";

/**
 * The day a transaction counts on, as SQL. Usually that's the day it was
 * made. When the month closes on the card bill (budget_period = 'billing'),
 * a card purchase counts in the month whose bill it is on, so the month's
 * card spending is exactly what the bank takes on the billing day. It keeps
 * its own day when that falls inside the month, and moves to the nearest day
 * of it otherwise (an installment, or a purchase made after the bill closed).
 *
 * The rules match `billCycleEnd` in src/lib/period.ts.
 */

const CARD_PROVIDERS = BANK_PROVIDERS.filter((b) => b.kind === "card")
  .map((b) => `'${b.id}'`)
  .join(", ");

/**
 * @param alias table alias of the transactions row
 * @param base  SQL for the workspace's billing base (see `billingBase`), NULL when months don't close on the bill
 */
export function bookDaySql(alias: string, base: string): string {
  const made = `date(${alias}.date, 'localtime')`;
  const charged = `date(${alias}.processed_date, 'localtime')`;
  const dayNo = `CAST(strftime('%d', ${charged}) AS INTEGER)`;
  // A weekend or a holiday pushes the debit a few days; it's still the same bill.
  const bill = `CASE WHEN ${dayNo} > ${base} AND ${dayNo} <= ${base} + ${BILL_SLIP_DAYS}
    THEN date(${charged}, '-' || (${dayNo} - ${base}) || ' days') ELSE ${charged} END`;
  const cycleStart = `date(${bill}, '-' || ${base} || ' days', 'start of month', '+' || ${base} || ' days')`;
  return `CASE WHEN ${base} IS NULL OR ${alias}.provider NOT IN (${CARD_PROVIDERS}) OR ${charged} <= ${made}
    THEN ${made} ELSE MAX(MIN(${made}, ${bill}), ${cycleStart}) END`;
}

/** The billing base of each workspace whose months close on the card bill, as a subquery to join. */
export const BILLING_BASES_SQL = `
  SELECT p.workspace_id, CASE WHEN CAST(d.value AS INTEGER) >= 28 THEN 0 ELSE CAST(d.value AS INTEGER) END AS base
  FROM main.workspace_settings p
  JOIN main.workspace_settings d ON d.workspace_id = p.workspace_id AND d.key = 'billing_day'
  WHERE p.key = 'budget_period' AND p.value = 'billing'`;
