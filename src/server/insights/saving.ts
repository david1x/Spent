import "server-only";

import { getDb } from "../db";
import type { Insight } from "@/lib/insights-types";
import type { Asset } from "@/lib/assets-types";
import { dayOfPeriod, type Period } from "@/lib/period";
import { buildAssets } from "./assets";

/** Past this many days a month without the usual deposit is worth a word. */
const MISSING_AFTER_DAY = 20;
/** Smaller than this isn't a savings habit. */
const HABIT_MIN = 100;

/** Findings about savings and investments. Always the whole workspace, like the page they lead to. */
export function savingInsights(workspaceId: number, now: Date, period: Period): Insight[] {
  const any = getDb()
    .prepare(
      `SELECT 1 FROM bank_credentials c WHERE c.workspace_id = ? AND (
         EXISTS (SELECT 1 FROM manual_accounts m WHERE m.credential_id = c.id AND m.purpose != 'spending')
         OR EXISTS (SELECT 1 FROM account_balances b WHERE b.credential_id = c.id AND b.savings = 1)) LIMIT 1`
    )
    .get(workspaceId);
  if (!any) return [];
  const { assets, saved, today } = buildAssets(workspaceId, now);
  const out: Insight[] = [];
  const link = { page: "savings" } as const;
  const id = (a: Asset) => `${a.credentialId}:${a.accountNumber}`;
  const nameOf = (a: Asset) => a.name || a.provider;
  const thisMonth = saved.months[saved.months.length - 1];

  for (const a of assets) {
    if (a.goal && a.value >= a.goal.target) {
      out.push({
        id: `asset_goal_reached:${id(a)}:${a.goal.target}`,
        type: "asset_goal_reached",
        severity: "good",
        score: 900,
        params: { name: nameOf(a), target: a.goal.target },
        link,
      });
    } else if (a.goal?.onTrack === false && a.goal.targetDay && a.goal.neededPerMonth !== null) {
      out.push({
        id: `asset_goal_behind:${id(a)}:${today.slice(0, 7)}`,
        type: "asset_goal_behind",
        severity: "info",
        score: 350,
        params: {
          name: nameOf(a),
          missing: Math.round(a.goal.target - a.value),
          date: a.goal.targetDay,
          needed: Math.round(a.goal.neededPerMonth),
          monthly: Math.round(a.monthly),
        },
        link,
      });
    }
  }

  const old = assets.filter((a) => a.stale).sort((a, b) => (a.valueDay < b.valueDay ? -1 : 1));
  if (old.length > 0) {
    out.push({
      id: `asset_stale:${today.slice(0, 7)}`,
      type: "asset_stale",
      severity: "info",
      score: 120,
      params: { name: nameOf(old[0]), date: old[0].valueDay, count: old.length },
      link,
    });
  }

  const usual = saved.average ?? 0;
  const lastThree = saved.months.slice(-4, -1);
  const habit = usual >= HABIT_MIN && lastThree.every((m) => m.fromAccounts > 0);
  if (habit && thisMonth.amount <= 0 && dayOfPeriod(period, now) >= MISSING_AFTER_DAY) {
    out.push({
      id: `saving_missing:${thisMonth.from}`,
      type: "saving_missing",
      severity: "info",
      score: 300,
      params: { usual: Math.round(usual) },
      link,
    });
  }
  if (saved.rate !== null && saved.rate >= 0.03) {
    out.push({
      id: `saved_share:${thisMonth.from}`,
      type: "saved_share",
      severity: "good",
      score: 220,
      params: {
        pct: Math.round(saved.rate * 100),
        amount: Math.round(thisMonth.fromAccounts),
        // The average has money from outside in it, so it only compares when this month has none.
        usual: usual > 0 && thisMonth.amount === thisMonth.fromAccounts ? Math.round(usual) : null,
      },
      link,
      spark: {
        points: saved.months.slice(-6).map((m) => ({ day: m.from, value: Math.max(0, Math.round(m.amount)) })),
        mark: 5,
      },
    });
  }
  return out;
}
