/**
 * GET /api/cash: what's in the bank now and what's still due before the
 * period ends. Every number is computed in src/server/insights/cash.ts.
 */

export interface CashAccount {
  credentialId: number;
  provider: string;
  label: string | null;
  accountNumber: string;
  /** In the account's own currency. */
  balance: number;
  currency: string;
  /** In shekels; foreign currency at today's rate. */
  balanceIls: number;
  /** A deposit or savings plan: shown, not counted as money to spend. */
  savings: boolean;
  /** When the bank last reported it (UTC, SQLite format). Now, for an account kept by hand. */
  updatedAt: string;
  /** Kept by hand (a cash wallet). */
  manual: boolean;
  /** Typed in by the user, for a bank that doesn't report one. */
  byUser: boolean;
  /** Reported more than a few days ago. */
  stale: boolean;
}

/**
 * What the user really has left: money in every account, less card purchases
 * already made that the bank hasn't been charged for yet. It reads as
 * `carriedIn + income - spent - saved + other = left`.
 */
export interface CashLeft {
  /** Off: only this period's income less its spending. */
  carryOver: boolean;
  left: number;
  /** What earlier periods left behind. */
  carriedIn: number;
  /** This period's totals, the same ones the rest of the app shows. */
  income: number;
  spent: number;
  /** Moved to savings and investments, less what came back. Not spending, but no longer free. */
  saved: number;
  /** Money that moved without counting: transfers out, excluded rows, pending charges. */
  other: number;
  /** Card purchases waiting to be charged, as a positive number. */
  cardsDue: number;
  periodStart: string;
}

/**
 * One month that closes on the card bill, as an equation:
 * `carriedIn + income - spent - saved - cardsPaid + other` is what the
 * accounts hold now (less `lateBill`), and with everything marked "due" it
 * becomes `left`: what will be there after the bill.
 */
export interface CashCycle {
  from: string;
  /** The day the card is charged. */
  to: string;
  /** False when no account has a balance, so only the bill itself is known. */
  hasBalance: boolean;
  /** What was in the accounts after the previous bill. */
  carriedIn: number;
  income: number;
  /** Salary and other regular income still on its way this month. */
  incomeDue: number;
  /** Paid straight from the account or from cash, not by card. */
  spent: number;
  spentDue: number;
  saved: number;
  savedDue: number;
  /** Card bills the bank already paid this month. */
  cardsPaid: number;
  /** Card purchases waiting for this month's bill. */
  cardsDue: number;
  /** Money that moved without counting (transfers, excluded rows). */
  other: number;
  left: number;
  /** The previous bill, when the bank hasn't shown it yet. Already taken off `carriedIn`. */
  lateBill: number;
  /** Installments that will join this bill and aren't listed yet. */
  moreInstallments: number;
  /** Purchases that usually still join the bill from this point of the month. Null without enough history. */
  morePurchases: number | null;
  /** `left` after those two. */
  usualLeft: number;
}

/** The next salary (the largest regular income). A date in the past means it's late. */
export interface NextIncome {
  date: string;
  amount: number;
  label: string;
}

/** A connected bank with no balance: it can't be part of what's left. */
export interface AccountWithoutBalance {
  credentialId: number;
  provider: string;
  label: string | null;
}

export type CashEventKind = "card_bill" | "bill" | "saving" | "income";

export interface CashEvent {
  date: string;
  kind: CashEventKind;
  label: string;
  /** Signed: negative leaves the bank. */
  amount: number;
  /** A usage-based bill, or a card statement still collecting purchases. */
  estimated: boolean;
  /** Expected in the last few days and not seen yet (a salary that's a day late). */
  late?: boolean;
  /** Set when months close on the card bill: the last day of the month this bill closes. */
  billMonth?: string;
  /** Card statements: which card, how many purchases, and whether it still takes new ones. */
  card?: { credentialId: number; accountNumber: string; count: number; open: boolean; immediate: boolean };
}

export interface CashStatus {
  /** The workspace has a bank login (not just cards). */
  hasBank: boolean;
  accounts: CashAccount[];
  /** Every account but savings, in shekels. */
  available: number;
  savings: number;
  /** The oldest bank balance (UTC, SQLite format). Null when every account is kept by hand. */
  asOf: string | null;
  /** Null when no account has a balance. */
  left: CashLeft | null;
  /** Set when months close on the card bill. */
  cycle: CashCycle | null;
  nextIncome: NextIncome | null;
  withoutBalance: AccountWithoutBalance[];
  today: string;
  periodStart: string;
  periodEnd: string;
  /** Tomorrow through the period's last day, oldest first, after anything late. */
  events: CashEvent[];
  /** `available` after every event. */
  projected: number;
  /**
   * Early next period, through the last card statement whose purchases are
   * already made: those statements and the recurring items due by then.
   */
  later: CashEvent[];
  /** `projected` after those too. */
  projectedAfterLater: number;
}
