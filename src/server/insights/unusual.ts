import "server-only";

import { toISODay } from "@/lib/period";
import type { RecurringSeries } from "@/lib/insights-types";
import { type InsightRow, loadInsightRows } from "./data";
import { loadFeedback } from "./feedback";
import { addDays } from "./math";
import { buildMerchantKeys } from "./merchant";
import { loadOverrides } from "./overrides";
import { detectRecurring } from "./recurring";
import { largeCharges, type LargeCharge } from "./signals";

/** Rows that belong to a recurring expense or an installment plan. */
export function fixedMatcher(series: RecurringSeries[], keys: Map<string, string>): (r: InsightRow) => boolean {
  const whole = new Set<string>();
  const amounts = new Map<string, number[]>();
  for (const s of series) {
    if (s.direction !== "expense") continue;
    if (s.key.includes("@")) amounts.set(s.merchantKey, [...(amounts.get(s.merchantKey) ?? []), s.typical]);
    else whole.add(s.merchantKey);
  }
  return (r) => {
    if (r.isInstallment) return true;
    const k = keys.get(r.description) ?? r.description;
    if (whole.has(k)) return true;
    return (amounts.get(k) ?? []).some((a) => Math.abs(-r.amount - a) <= Math.max(2, 0.15 * a));
  };
}

/** With less history than this, everything looks new and nothing has a usual size. */
const MIN_HISTORY_DAYS = 45;

/** Purchases of the last month that are big for this user: the ones Insights points at, all of them. */
export function findLargeCharges(workspaceId: number, now = new Date()): LargeCharge[] {
  const today = toISODay(now);
  const rows = loadInsightRows(workspaceId, now);
  if (rows.length === 0 || rows[0].day > addDays(today, -MIN_HISTORY_DAYS)) return [];
  const feedback = loadFeedback(workspaceId, now);
  const keys = buildMerchantKeys(workspaceId, rows.map((r) => r.description));
  const series = detectRecurring(rows.filter((r) => !r.oneTime), keys, {
    today,
    historyStart: rows[0].day,
    excluded: feedback.notRecurring,
    overrides: loadOverrides(workspaceId),
  });
  return largeCharges(rows, keys, today, fixedMatcher(series, keys), Infinity).filter(
    (l) => !feedback.notUnusual.has(`txn:${l.row.id}`)
  );
}
