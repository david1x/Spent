/**
 * Savings and investments: money that moved but wasn't spent. GET /api/assets
 * is computed in src/server/insights/assets.ts.
 */

export type AssetPurpose = "savings" | "investment";

export const ASSET_TYPES = {
  savings: ["savings", "deposit", "emergency"],
  investment: ["brokerage", "hishtalmut", "gemel", "pension", "crypto", "other"],
} as const satisfies Record<AssetPurpose, readonly string[]>;

export type AssetType = (typeof ASSET_TYPES)[AssetPurpose][number];

export function purposeOf(type: string): AssetPurpose | null {
  if ((ASSET_TYPES.savings as readonly string[]).includes(type)) return "savings";
  return (ASSET_TYPES.investment as readonly string[]).includes(type) ? "investment" : null;
}

/** Past periods an average looks at. */
export const PACE_PERIODS = 6;

export interface AssetGoal {
  target: number;
  /** YYYY-MM-DD, or null for "whenever". */
  targetDay: string | null;
  /** 0 to 1. */
  progress: number;
  /** What it takes a month from now to make the date. */
  neededPerMonth: number | null;
  /** First day of the month it's reached at the current pace. */
  expectedMonth: string | null;
  /** The current pace makes the date. Null without a date. */
  onTrack: boolean | null;
}

export interface AssetFlow {
  /** The row on this account, which is the one to delete. */
  id: number;
  date: string;
  /** Positive went in. */
  amount: number;
  description: string;
  /** Where it came from or went to. Null for money that never passed through an account here (an employer's part). */
  accountLabel: string | null;
  accountProvider: string | null;
  /** The other half is a row the bank reported. */
  fromBank: boolean;
}

export interface AssetValue {
  day: string;
  value: number;
}

export interface Asset {
  credentialId: number;
  accountNumber: string;
  /** `bank`: a savings account the bank reports by itself. */
  source: "manual" | "bank";
  purpose: AssetPurpose;
  type: AssetType;
  provider: string;
  name: string;
  /** What it's worth now, in shekels. */
  value: number;
  /** Deposits less withdrawals. Null when the bank only reports a balance. */
  putIn: number | null;
  /** `value` less `putIn`. */
  gain: number | null;
  /** Against what was put in, as a fraction. Null when that says nothing. */
  gainRate: number | null;
  /** The last day someone said what it's worth. */
  valueDay: string;
  /** An investment nobody updated in a while. */
  stale: boolean;
  openingBalance: number;
  openingPutIn: number | null;
  openingDate: string | null;
  /** Average monthly deposit lately. */
  monthly: number;
  /** The months that average is of, newest first. */
  monthlyPeriods: { from: string; to: string; amount: number }[];
  goal: AssetGoal | null;
  /** Newest first. */
  flows: AssetFlow[];
  flowCount: number;
  /** Values typed in or reported, newest first. */
  values: AssetValue[];
}

/** A payment that looks like savings and isn't linked to an account yet. */
export interface AssetSuggestion {
  key: string;
  description: string;
  /** The newest one, which stands for the rest. */
  transactionId: number;
  count: number;
  total: number;
  /** The usual amount. */
  typical: number;
  lastDate: string;
  type: AssetType;
}

export interface SavedMonth {
  from: string;
  to: string;
  /** Net of withdrawals. */
  amount: number;
  /** The part that left accounts Spent tracks. */
  fromAccounts: number;
  current: boolean;
}

export interface NetWorthPoint {
  day: string;
  /** Banks and wallets, less card purchases not charged yet. */
  accounts: number;
  savings: number;
  investments: number;
}

export interface AssetsPayload {
  today: string;
  totals: NetWorthPoint & {
    netWorth: number;
    /** Already taken off `accounts`. */
    cardsDue: number;
    gain: number | null;
  };
  saved: {
    /** Oldest first, the current period last. */
    months: SavedMonth[];
    /** Average of past periods since the first deposit. Null without any. */
    average: number | null;
    income: number;
    /** Share of this period's income that went to savings, 0 to 1. */
    rate: number | null;
  };
  /** Month ends, then today. Empty when there's too little to draw. */
  history: NetWorthPoint[];
  assets: Asset[];
  suggestions: AssetSuggestion[];
}

export interface AssetInput {
  type: AssetType;
  name: string;
  /** What it's worth on `openingDate`. */
  openingBalance: number;
  openingDate: string;
  /** Null: the same as the opening balance. */
  openingPutIn: number | null;
  goal: { target: number; targetDay: string | null } | null;
}

export interface AssetFlowInput {
  direction: "in" | "out";
  amount: number;
  date: string;
  /** The account it came from or went to; null for money from outside. */
  account: { credentialId: number; accountNumber: string } | null;
  note: string | null;
}

export interface AssetLinkInput {
  transactionId: number;
  credentialId: number;
  accountNumber: string;
  /** Also every payment like it, past and future. */
  always: boolean;
}
