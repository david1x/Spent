"use client";

import { insightGroup, type Insight, type InsightType } from "./insights-types";
import { readStored, useStored, writeStored } from "./stored";

/** The one finding shown when the app opens, and the choice to have none. Kept in this browser. */
const ON_KEY = "spent.insightPopup.on";
const LAST_KEY = "spent.insightPopup.last";
const SEEN_KEY = "spent.insightPopup.seen";
const SEEN_MAX = 200;

const parseOn = (raw: string): boolean => raw !== "0";

export function useInsightPopupOn(): boolean {
  return useStored(ON_KEY, parseOn, true);
}

export function setInsightPopupOn(on: boolean): void {
  writeStored(ON_KEY, on ? "1" : "0");
}

function today(): string {
  return new Date().toDateString();
}

function seen(): string[] {
  try {
    const list: unknown = JSON.parse(readStored(SEEN_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** One a day at most: a second pop-up is where people stop reading them. */
export function popupDueToday(): boolean {
  return readStored(LAST_KEY) !== today();
}

export function markPopupShown(insight: Insight): void {
  writeStored(LAST_KEY, today());
  writeStored(SEEN_KEY, JSON.stringify([...seen().filter((id) => id !== insight.id), insight.id].slice(-SEEN_MAX)));
}

/** Suggestions and housekeeping can wait for the Insights page. */
const NOT_NEWS = new Set<InsightType>(["budget_suggest", "merchant_merge", "fees", "refund", "new_recurring", "installments_ending", "asset_stale", "saved_share"]);
const MIN_SCORE = 250;

/** The most telling finding this browser hasn't popped up yet. */
export function pickPopup(feed: Insight[]): Insight | null {
  const old = new Set(seen());
  const fresh = feed.filter((i) => !NOT_NEWS.has(i.type) && i.score >= MIN_SCORE && !old.has(i.id));
  // Something urgent first, then what's coming while there's time to act on it.
  return (
    fresh.find((i) => i.severity === "alert") ?? fresh.find((i) => insightGroup(i) === "ahead") ?? fresh[0] ?? null
  );
}
