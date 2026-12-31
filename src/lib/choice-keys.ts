/**
 * Choices kept on the server, so the phone and the computer show the same
 * numbers. Everything else in `stored.ts` stays in the browser: hiding
 * amounts, for one, depends on who is standing next to this screen.
 */

export type Choices = Record<string, string>;

export const WORKSPACE_KEY = "spent.activeWorkspaceId";
const SCOPE_PREFIX = "spent:scope:";

/** The account filter belongs to a workspace, since bank login ids do. */
export const scopeKey = (workspaceId: number) => `${SCOPE_PREFIX}${workspaceId}`;

const SHARED = new Set([
  WORKSPACE_KEY,
  "spent.home.leftShows",
  "spent.home.billingOffer",
  "spent.transactions.datesBy",
  "spent.dashboard.viewMode",
  "spent.budgets.view",
  "spent.budgets.trendRange",
  "spent.welcome.done",
  "spent.insightPopup.on",
  "spent.insightPopup.last",
  "spent.insightPopup.seen",
  "spent.toastSeconds",
]);

/** The bar size of the spending chart, one per view. */
const UNIT_RE = /^spent\.budgets\.unit\.[a-z0-9-]{1,20}$/i;
const SCOPE_RE = /^spent:scope:[1-9]\d{0,9}$/;

export function isSharedChoice(key: string): boolean {
  return SHARED.has(key) || SCOPE_RE.test(key) || UNIT_RE.test(key);
}

export const isScopeKey = (key: string): boolean => SCOPE_RE.test(key);

export const MAX_CHOICE_LENGTH = 40_000;
