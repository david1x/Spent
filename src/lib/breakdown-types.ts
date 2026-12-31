/**
 * GET /api/breakdown: the transactions behind one number on screen. Every set
 * is read the same way as the number it explains (src/server/insights/breakdown.ts),
 * so its rows add up to exactly that number.
 */

export type BreakdownQuery =
  /**
   * Counted spending or income in a range, by the day it counts on. `whole`
   * is how Insights counts: a payment spread over months once, where it was made.
   */
  | { of: "spending" | "income"; from: string; to: string; category?: number | number[] | "none"; whole?: true }
  /** Home's "not counted": left an account and isn't spending. */
  | { of: "notCounted"; from: string; to: string }
  /** Moved from spending accounts to savings, less what came back. */
  | { of: "saved"; from: string; to: string }
  /** What went into savings accounts, from anywhere, or only from the user's own accounts or outside them. */
  | { of: "deposits"; from: string; to: string; source?: "accounts" | "outside" }
  /** The "left" card's own "not counted" step. */
  | { of: "leftOther" }
  /** One line of the billing month's equation, the part that already happened. */
  | { of: "cycle"; part: CyclePart }
  /** One card's statement. */
  | { of: "statement"; credentialId: number; accountNumber: string; date: string; immediate?: boolean }
  /** Everything that moved one account since a day. */
  | { of: "account"; credentialId: number; accountNumber: string; from: string }
  /** Past payments to one business, or from it. */
  | { of: "merchant"; merchant: string; direction: "out" | "in" }
  | { of: "fees" | "foreign"; merchant?: string }
  /** The totals above the Transactions list, with that page's own filters. */
  | { of: "upcomingBill"; credentialId: number; date: string }
  | { of: "listSpent" | "listIncome" | "listNotCounted"; list: string };

export type CyclePart = "income" | "spending" | "saving" | "card_bill" | "other";

/** Why a row is in a "not counted" sum. */
export type BreakdownReason = "transfer" | "excluded" | "pending" | "noBalance" | "spread";

export interface BreakdownRow {
  id: number;
  /** The day it was made. */
  day: string;
  description: string;
  /** Its part of the total, with the total's own sign. */
  amount: number;
  categoryId: number | null;
  categoryName: string | null;
  categoryColor: string | null;
  accountLabel: string | null;
  provider: string;
  accountNumber: string;
  installmentNumber: number | null;
  installmentTotal: number | null;
  spreadMonths: number | null;
  pending: boolean;
  reason?: BreakdownReason;
}

export interface BreakdownRows {
  total: number;
  /** Largest first. */
  rows: BreakdownRow[];
}
