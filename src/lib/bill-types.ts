/**
 * GET /api/bills: the credit card bills, one per billing month. Everything is
 * computed in src/server/insights/bills.ts.
 */

/**
 * upcoming: not charged yet. paid: the bank's debit was found, same amount.
 * different: a debit was found with another amount. waiting: due, and the bank
 * hasn't shown it yet. unknown: no connected bank shows it.
 */
export type BillStatus = "upcoming" | "paid" | "different" | "waiting" | "unknown";

export interface BillCard {
  credentialId: number;
  accountNumber: string;
  label: string | null;
  provider: string;
  /** Day the card company charges it (the latest, for purchases charged right away). */
  date: string;
  /** Positive: what the bank pays. */
  total: number;
  count: number;
  /** Purchases charged on the day they were made, not on the monthly bill. */
  immediate: boolean;
  status: BillStatus;
  /** The bank's payment, when found. */
  debit: { date: string; amount: number } | null;
}

export interface BillCycle {
  from: string;
  /** The billing month's last day: the day the main card is charged. */
  to: string;
  state: "past" | "current" | "future";
  total: number;
  /** The part of `total` still waiting for the card company's approval. */
  pending: number;
  count: number;
  /** Installments agreed to that aren't on the statement yet. Not part of `total`. */
  installments: number;
  cards: BillCard[];
}

export interface BillsOverview {
  /** Null when no card bill was seen yet. */
  billingDay: number | null;
  today: string;
  /** Oldest first. */
  cycles: BillCycle[];
}

export interface BillCycleDetail {
  from: string;
  to: string;
  total: number;
  categories: {
    /** Null: no category yet. */
    categoryId: number | null;
    name: string | null;
    color: string | null;
    icon: string | null;
    total: number;
    count: number;
  }[];
  purchases: {
    id: number;
    description: string;
    /** Day it was bought. */
    day: string;
    chargeDay: string;
    /** Positive: money out. */
    amount: number;
    status: "completed" | "pending";
    credentialId: number;
    accountNumber: string;
    installmentNumber: number | null;
    installmentTotal: number | null;
    categoryId: number | null;
    categoryName: string | null;
    categoryColor: string | null;
  }[];
}
