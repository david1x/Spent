import "server-only";

import { getDb } from "../db";
import { countWorkspaces, getWorkspace } from "../db/queries/workspaces";
import { loadStatements } from "../insights/bills";
import { buildCashStatus } from "../insights/cash";
import { addDays, daysBetween } from "../insights/math";
import { findLargeCharges } from "../insights/unusual";
import { listAllWorkspaceIds } from "../lib/workspace-context";
import { toISODay } from "@/lib/period";
import { syncErrorKey } from "@/lib/sync-error";
import { deliver, hasChannel, type Notice } from "./send";
import { billDays, claim, eventOn, forgetOlderThan, unclaim } from "./store";
import { noticeText } from "./text";

/** What the user is told about. Each piece of news goes out once. */

/** A purchase the bank reports this late is old news. */
const PURCHASE_DAYS = 10;
/** So one sync that brings a lot at once doesn't ring all day. */
const MAX_PURCHASES = 3;
/** A bank that keeps failing is mentioned again after this long. */
const FAILURE_AGAIN_DAYS = 7;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 80);

/** With several workspaces, says which one. */
function inWorkspace(title: string, workspaceId: number): string {
  const name = countWorkspaces() > 1 ? getWorkspace(workspaceId)?.name : null;
  return name ? `${title} (${oneLine(name)})` : title;
}

async function announce(key: string, notice: Notice): Promise<void> {
  if (!claim(key)) return;
  let sent = false;
  try {
    sent = await deliver(notice);
  } finally {
    if (!sent) unclaim(key);
  }
}

/** Card bills leaving the bank in the next few days, one notice per day of charge. */
export async function announceBills(now = new Date()): Promise<void> {
  if (!eventOn("billSoon") || !hasChannel()) return;
  const today = toISODay(now);
  const until = addDays(today, billDays());
  for (const workspaceId of listAllWorkspaceIds()) {
    const { t, money, day, bank } = noticeText();
    const byDay = new Map<string, { name: string; total: number }[]>();
    for (const s of loadStatements(workspaceId, today, today)) {
      if (s.immediate || s.total <= 0 || s.date < today || s.date > until || s.debit) continue;
      const name = `${bank(s.provider, s.label)} ${s.accountNumber.slice(-4)}`;
      byDay.set(s.date, [...(byDay.get(s.date) ?? []), { name, total: s.total }]);
    }
    for (const [date, cards] of byDay) {
      const total = cards.reduce((sum, c) => sum + c.total, 0);
      const cash = buildCashStatus(workspaceId, now);
      const title = t("billSoon.title", { days: daysBetween(today, date) });
      const lines = [
        t("billSoon.body", {
          date: day(date),
          amount: money(total),
          cards: cards.map((c) => (cards.length > 1 ? `${c.name}: ${money(c.total)}` : c.name)).join(", "),
        }),
      ];
      if (cash.hasBank) {
        lines.push(t(cash.available < total ? "billSoon.short" : "billSoon.balance", { amount: money(cash.available) }));
      }
      await announce(`bill:${workspaceId}:${date}`, {
        title: inWorkspace(title, workspaceId),
        body: lines.join("\n"),
        brief: { title, body: t("billSoon.brief", { date: day(date) }) },
        url: "/bills",
        tag: `bill-${workspaceId}-${date}`,
      });
    }
  }
}

export interface SyncOutcome {
  credentialId: number;
  provider: string;
  label: string;
  ok: boolean;
  errorMessage?: string;
  syncRunId?: number;
  /** Not tried, because another sync was already on it. */
  skipped?: boolean;
}

/** Banks a sync nobody was watching couldn't read. */
export async function announceSyncFailures(outcomes: SyncOutcome[]): Promise<void> {
  if (!eventOn("syncFailed") || !hasChannel()) return;
  forgetOlderThan(FAILURE_AGAIN_DAYS, "sync:");
  const failed = outcomes.filter((o) => !o.ok && !o.skipped && claim(`sync:${o.credentialId}`));
  if (failed.length === 0) return;
  const { t, tSync, bank } = noticeText();
  const why = (o: SyncOutcome) => {
    const known = syncErrorKey(o.errorMessage);
    return known ? tSync(known) : t("syncFailed.unknown");
  };
  const title = t("syncFailed.title", { count: failed.length, bank: bank(failed[0].provider, failed[0].label) });
  let sent = false;
  try {
    sent = await deliver({
      title,
      body: failed.length === 1 ? why(failed[0]) : failed.map((o) => `${bank(o.provider, o.label)}: ${why(o)}`).join("\n"),
      brief: { title: t("syncFailed.briefTitle"), body: t("syncFailed.brief") },
      url: "/settings/bank",
      tag: "sync-failed",
    });
  } finally {
    if (!sent) failed.forEach((o) => unclaim(`sync:${o.credentialId}`));
  }
}

/** Purchases these sync runs brought in that are big for this user. */
export async function announceBigPurchases(workspaceId: number, syncRunIds: number[], now = new Date()): Promise<void> {
  if (syncRunIds.length === 0 || !eventOn("bigPurchase") || !hasChannel()) return;
  const isNew = getDb()
    .prepare(
      "SELECT 1 FROM transactions WHERE id = ? AND is_manual = 0 AND sync_run_id IN (SELECT value FROM json_each(?))"
    )
    .pluck();
  const since = addDays(toISODay(now), -PURCHASE_DAYS);
  const runs = JSON.stringify(syncRunIds);
  const found = findLargeCharges(workspaceId, now)
    .filter((l) => l.row.day >= since && isNew.get(l.row.id, runs) !== undefined)
    .slice(0, MAX_PURCHASES);
  const { t, money, day } = noticeText();
  for (const { row, firstTime } of found) {
    const amount = money(-row.amount);
    const merchant = oneLine(row.description);
    // The same purchase comes back under a new row once the card company approves it.
    await announce(`purchase:${workspaceId}:${row.day}:${Math.round(-row.amount)}`, {
      title: inWorkspace(t("bigPurchase.title", { amount }), workspaceId),
      body: `${t("bigPurchase.body", { merchant, date: day(row.day) })}\n${t(firstTime ? "bigPurchase.firstTime" : "bigPurchase.check")}`,
      brief: { title: t("bigPurchase.briefTitle"), body: t("bigPurchase.brief") },
      url: `/transactions?${new URLSearchParams({ search: row.description, from: row.bookDay, to: row.bookDay })}`,
      tag: `purchase-${row.id}`,
    });
  }
}

/** After any sync. Runs on its own: a notice that fails must not fail the sync. */
export function afterSync(workspaceId: number, outcomes: SyncOutcome[], otherWorkspaceIds: Iterable<number> = []): void {
  // Working again, so the next failure is news.
  for (const o of outcomes) if (o.ok) unclaim(`sync:${o.credentialId}`);
  const runs = outcomes.flatMap((o) => (o.ok && o.syncRunId ? [o.syncRunId] : []));
  void (async () => {
    for (const id of new Set([workspaceId, ...otherWorkspaceIds])) await announceBigPurchases(id, runs);
  })().catch(logFailure);
}

/** Only the kind of error: a message could quote a purchase or an address. */
export function logFailure(err: unknown): void {
  console.error("[notify] failed:", err instanceof Error ? err.name : "unknown error");
}
