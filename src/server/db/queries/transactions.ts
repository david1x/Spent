import "server-only";

import { getDb } from "../index";
import { computeDedupHash } from "../../lib/dedup";
import { detectKind } from "../../lib/transfers";
import { countedSql, notCountedSql } from "./counted";
import { scopeSql } from "../../lib/scope";
import { getCardRouteMap } from "../../lib/card-routes";
import { isSameSeries, mayHaveSeries } from "../../lib/description-series";
import { normalizeCurrency } from "@/lib/currency";
import { estimateIlsCharge, needsIlsEstimate } from "../../lib/fx-estimate";
import { refreshEstimatedCharges } from "../../lib/fx-rates";
import { MAX_SPREAD_MONTHS } from "../spend-view";
import { bookDaySql } from "../book-day";
import { getBillingBase } from "./settings";
import { unlinkFromWallet } from "../../lib/withdrawals";
import type {
  TransactionWithCategory,
  MonthlySummary,
  MerchantSummary,
  CategoryBreakdown,
  TransactionListAggregates,
  InstallmentPlan,
  TransactionHistory,
  TransactionSplit,
} from "@/lib/types";
import { UNCATEGORIZED_ID } from "@/lib/types";
import {
  isTransactionSortField,
  TRANSACTION_SORT_SQL,
} from "@/lib/transaction-sort";
/**
 * "expense" / "income" split by sign only. "spending" / "counted_income" are
 * the counted rows of each kind, and "not_counted" is the rest, so the three
 * partition the list the same way the Transactions page totals do. Spending
 * includes refunds on a card: they have a plus, and lower what was spent.
 */
export type TransactionKindFilter =
  | "expense"
  | "income"
  | "all"
  | "spending"
  | "counted_income"
  | "not_counted";

/** Row counts toward spending/income totals (alias `t`). */
function countedRowSql(): string {
  return `(t.kind != 'transfer' AND ${countedSql("t")})`;
}

function kindFilterSql(kind: TransactionKindFilter): string | null {
  switch (kind) {
    case "income":
      return "t.charged_amount > 0";
    case "expense":
      return "t.charged_amount < 0";
    case "spending":
      return `${countedRowSql()} AND t.kind = 'expense'`;
    case "counted_income":
      return `${countedRowSql()} AND t.kind = 'income'`;
    case "not_counted":
      return `NOT ${countedRowSql()}`;
    default:
      return null;
  }
}

interface RawTransaction {
  accountNumber: string;
  date: string;
  processedDate: string;
  originalAmount: number;
  originalCurrency: string;
  chargedAmount: number;
  chargedCurrency?: string;
  description: string;
  memo?: string;
  type: "normal" | "installments";
  status: "completed" | "pending";
  identifier?: string | number;
  installmentNumber?: number;
  installmentTotal?: number;
}

interface InsertResult {
  added: number;
  updated: number;
  /** Other workspaces that received rows because a card is routed there. */
  routedWorkspaceIds: number[];
  /** How many times each pending row came back this time, keyed "workspaceId:dedupHash". */
  pendingSeen: Map<string, number>;
}

export function insertTransactions(
  workspaceId: number,
  transactions: RawTransaction[],
  provider: string,
  credentialId: number,
  syncRunId: number
): InsertResult {
  const db = getDb();
  let added = 0;
  let updated = 0;

  // Hashes are counted per workspace, since a routed card's rows dedup
  // against the workspace they land in.
  const hashCounts = new Map<string, number>();
  const pendingSeen = new Map<string, number>();
  const routes = getCardRouteMap(credentialId);
  const routedWorkspaceIds = new Set<number>();

  const existingCountStmt = db.prepare(
    "SELECT COUNT(*) as count FROM transactions WHERE workspace_id = ? AND dedup_hash = ?"
  );

  const insertStmt = db.prepare(`
    INSERT INTO transactions (
      workspace_id, account_number, date, processed_date, original_amount, original_currency,
      charged_amount, charged_currency, description, memo, type, status,
      identifier, installment_number, installment_total, provider, credential_id,
      sync_run_id, dedup_hash, dedup_sequence, kind, charged_estimated
    ) VALUES (
      @workspaceId, @accountNumber, @date, @processedDate, @originalAmount, @originalCurrency,
      @chargedAmount, @chargedCurrency, @description, @memo, @type, @status,
      @identifier, @installmentNumber, @installmentTotal, @provider, @credentialId,
      @syncRunId, @dedupHash, @dedupSequence, @kind, @chargedEstimated
    )
    ON CONFLICT(workspace_id, dedup_hash, dedup_sequence) DO UPDATE SET
      status = CASE WHEN transactions.status = 'pending' THEN excluded.status ELSE transactions.status END,
      -- A real shekel amount replaces an estimate (migration 025). An amount
      -- the user typed in stays; what the bank says goes to charged_auto, for
      -- "use the automatic amount" (migration 033).
      charged_amount = CASE WHEN transactions.charged_by_user = 1 THEN transactions.charged_amount
                            WHEN transactions.status = 'pending'
                              OR (transactions.charged_estimated = 1 AND excluded.charged_estimated = 0)
                            THEN excluded.charged_amount ELSE transactions.charged_amount END,
      charged_estimated = CASE WHEN transactions.charged_by_user = 1 THEN 0
                               WHEN transactions.status = 'pending' OR transactions.charged_estimated = 1
                               THEN excluded.charged_estimated ELSE transactions.charged_estimated END,
      charged_auto = CASE WHEN transactions.charged_by_user = 1
                           AND (transactions.status = 'pending'
                                OR (transactions.charged_auto_estimated = 1 AND excluded.charged_estimated = 0))
                          THEN excluded.charged_amount ELSE transactions.charged_auto END,
      charged_auto_estimated = CASE WHEN transactions.charged_by_user = 1
                                     AND (transactions.status = 'pending' OR transactions.charged_auto_estimated = 1)
                                    THEN excluded.charged_estimated ELSE transactions.charged_auto_estimated END,
      processed_date = CASE WHEN transactions.status = 'pending' THEN excluded.processed_date ELSE transactions.processed_date END,
      kind = transactions.kind,
      updated_at = CASE WHEN transactions.status = 'pending' THEN datetime('now') ELSE transactions.updated_at END
  `);

  const batchInsert = db.transaction(() => {
    for (const txn of transactions) {
      const hash = computeDedupHash({
        accountNumber: txn.accountNumber,
        date: txn.date,
        originalAmount: txn.originalAmount,
        originalCurrency: txn.originalCurrency,
        description: txn.description,
        identifier: txn.identifier,
        installmentNumber: txn.installmentNumber,
        installmentTotal: txn.installmentTotal,
      });

      const targetWorkspaceId = routes.get(txn.accountNumber) ?? workspaceId;
      if (targetWorkspaceId !== workspaceId) routedWorkspaceIds.add(targetWorkspaceId);

      const countKey = `${targetWorkspaceId}:${hash}`;
      const batchCount = (hashCounts.get(countKey) ?? 0) + 1;
      hashCounts.set(countKey, batchCount);
      if (txn.status === "pending") pendingSeen.set(countKey, (pendingSeen.get(countKey) ?? 0) + 1);

      const { count: existingCount } = existingCountStmt.get(targetWorkspaceId, hash) as {
        count: number;
      };

      const sequence = batchCount - 1;
      const kind = detectKind(txn.description, provider, txn.chargedAmount);
      const estimate = needsIlsEstimate(txn.originalCurrency, txn.originalAmount, txn.chargedAmount)
        ? estimateIlsCharge(db, txn.originalCurrency, txn.originalAmount, txn.date)
        : null;

      const params = {
        workspaceId: targetWorkspaceId,
        accountNumber: txn.accountNumber,
        date: txn.date,
        processedDate: txn.processedDate,
        originalAmount: txn.originalAmount,
        originalCurrency: txn.originalCurrency,
        chargedAmount: estimate ?? txn.chargedAmount,
        chargedCurrency: estimate !== null ? "ILS" : (txn.chargedCurrency ?? null),
        chargedEstimated: estimate !== null ? 1 : 0,
        description: txn.description,
        memo: txn.memo ?? null,
        type: txn.type,
        status: txn.status,
        identifier: txn.identifier != null ? String(txn.identifier) : null,
        installmentNumber: txn.installmentNumber ?? null,
        installmentTotal: txn.installmentTotal ?? null,
        provider,
        credentialId,
        syncRunId: syncRunId,
        dedupHash: hash,
        dedupSequence: sequence,
        kind,
      };

      if (batchCount > existingCount) {
        insertStmt.run(params);
        added++;
      } else {
        const result = insertStmt.run(params);
        if (result.changes > 0) {
          updated++;
        }
      }
    }
  });

  batchInsert();
  return { added, updated, routedWorkspaceIds: [...routedWorkspaceIds], pendingSeen };
}

interface PendingRow {
  id: number;
  workspace_id: number;
  account_number: string;
  date: string;
  original_amount: number;
  original_currency: string;
  description: string;
  dedup_hash: string;
  dedup_sequence: number;
  category_id: number | null;
  category_source: string | null;
  is_excluded: number;
  display_name: string | null;
  note: string | null;
  charged_by_user: number;
  charged_amount: number;
  spread_months: number | null;
  one_time: number;
}

/** Days apart a pending charge and its settled row can be (the settled one can carry another time, or the next day). */
const SETTLE_WINDOW_DAYS = 3;

/**
 * Pending rows the bank stopped reporting as pending. A pending charge has
 * the card company's approval number, and the settled row that replaces it
 * has a voucher number (and sometimes another minute), so the two never
 * share a dedup hash and the settled one used to be added beside it.
 *
 * Runs after a successful sync, for the accounts that sync read. A pending
 * row this sync returned again stays. Otherwise its settled twin (same card,
 * amount, currency and description, within a few days) takes over whatever
 * the user set on it, and the pending row goes. With no twin, the charge was
 * cancelled: the row goes, unless the user edited it.
 *
 * Returns how many pending rows were removed.
 */
export function settleStalePending(
  credentialId: number,
  accountNumbers: string[],
  since: Date,
  pendingSeen: Map<string, number>
): number {
  if (accountNumbers.length === 0) return 0;
  const db = getDb();
  const marks = accountNumbers.map(() => "?").join(", ");
  const pending = db
    .prepare(
      `SELECT id, workspace_id, account_number, date, original_amount, original_currency, description,
              dedup_hash, dedup_sequence, category_id, category_source, is_excluded, display_name, note,
              charged_by_user, charged_amount, spread_months, one_time
       FROM transactions
       WHERE credential_id = ? AND status = 'pending' AND account_number IN (${marks}) AND date >= ?
       ORDER BY date, id`
    )
    .all(credentialId, ...accountNumbers, since.toISOString()) as PendingRow[];
  if (pending.length === 0) return 0;

  const findTwin = db.prepare(
    `SELECT id, category_source, display_name, note, charged_by_user, charged_amount, charged_estimated, spread_months
     FROM transactions
     WHERE workspace_id = ? AND credential_id = ? AND account_number = ? AND status = 'completed'
       AND original_amount = ? AND original_currency = ? AND description = ?
       AND abs(julianday(date) - julianday(?)) <= ${SETTLE_WINDOW_DAYS}
       AND id NOT IN (SELECT value FROM json_each(?))
     ORDER BY abs(julianday(date) - julianday(?)), id
     LIMIT 1`
  );
  const carryCategory = db.prepare(
    "UPDATE transactions SET category_id = ?, category_source = 'user', needs_review = 0 WHERE id = ?"
  );
  const carryText = db.prepare(
    "UPDATE transactions SET display_name = COALESCE(display_name, ?), note = COALESCE(note, ?), spread_months = COALESCE(spread_months, ?), one_time = MAX(one_time, ?), is_excluded = MAX(is_excluded, ?) WHERE id = ?"
  );
  const carryAmount = db.prepare(
    `UPDATE transactions SET charged_auto = charged_amount, charged_auto_estimated = charged_estimated,
       charged_amount = ?, charged_estimated = 0, charged_by_user = 1
     WHERE id = ? AND charged_by_user = 0`
  );
  const hasSplits = db.prepare("SELECT 1 FROM transaction_splits WHERE transaction_id = ?");
  const moveSplits = db.prepare("UPDATE transaction_splits SET transaction_id = ? WHERE transaction_id = ?");
  const moveRequests = db.prepare("UPDATE category_requests SET transaction_id = ? WHERE transaction_id = ?");
  const remove = db.prepare("DELETE FROM transactions WHERE id = ?");

  let removed = 0;
  const claimed: number[] = [];
  db.transaction(() => {
    for (const p of pending) {
      const seen = pendingSeen.get(`${p.workspace_id}:${p.dedup_hash}`) ?? 0;
      if (p.dedup_sequence < seen) continue;
      const twin = findTwin.get(
        p.workspace_id,
        credentialId,
        p.account_number,
        p.original_amount,
        p.original_currency,
        p.description,
        p.date,
        JSON.stringify(claimed),
        p.date
      ) as { id: number; category_source: string | null } | undefined;
      const edited =
        p.category_source === "user" ||
        p.is_excluded === 1 ||
        p.charged_by_user === 1 ||
        p.display_name != null ||
        p.note != null ||
        p.spread_months != null ||
        p.one_time === 1 ||
        hasSplits.get(p.id) !== undefined;
      if (twin) {
        claimed.push(twin.id);
        if (p.category_source === "user" && twin.category_source !== "user") carryCategory.run(p.category_id, twin.id);
        carryText.run(p.display_name, p.note, p.spread_months, p.one_time, p.is_excluded, twin.id);
        if (p.charged_by_user === 1) carryAmount.run(p.charged_amount, twin.id);
        moveRequests.run(twin.id, p.id);
        if (!hasSplits.get(twin.id)) moveSplits.run(twin.id, p.id);
      } else if (edited) {
        continue;
      }
      remove.run(p.id);
      removed++;
    }
  })();
  return removed;
}

export interface QueryParams {
  from?: string;
  to?: string;
  search?: string;
  category?: number;
  /**
   * Multi-id filter for parent-category aggregation. Takes precedence over
   * `category` when present and non-empty. Use it to fetch transactions
   * across all children of a parent category.
   */
  categoryIds?: number[];
  sort?: string;
  order?: "asc" | "desc";
  limit?: number;
  offset?: number;
  kind?: TransactionKindFilter;
  provider?: string;
  /** @deprecated Use credentialIds */
  credentialId?: number;
  credentialIds?: number[];
  /** Account keys: "12" for a whole login, "12:4321" for one card under it. */
  accounts?: string[];
  /** Also return per-segment counts, totals and per-day totals. */
  withAggregates?: boolean;
  /** Read from/to as the day of purchase, even when months close on the card bill. */
  byPurchaseDay?: boolean;
  /** Only the review queue (same rows countReviewQueue counts), any date. */
  reviewOnly?: boolean;
}

/**
 * Account filter keys from the Transactions page: "12" is a whole login,
 * "12:4321" is one account (usually one card) under that login.
 */
function appendAccountKeysFilter(
  conditions: string[],
  values: (string | number)[],
  keys: string[] | undefined,
  columnPrefix = ""
): void {
  if (!keys || keys.length === 0) return;
  const parts: string[] = [];
  for (const key of keys) {
    const [idPart, ...rest] = key.split(":");
    const id = Number(idPart);
    if (!Number.isInteger(id) || id <= 0) continue;
    if (rest.length === 0) {
      parts.push(`${columnPrefix}credential_id = ?`);
      values.push(id);
    } else {
      parts.push(`(${columnPrefix}credential_id = ? AND ${columnPrefix}account_number = ?)`);
      values.push(id, rest.join(":"));
    }
  }
  if (parts.length > 0) conditions.push(`(${parts.join(" OR ")})`);
}

function appendCredentialIdsFilter(
  conditions: string[],
  values: (string | number)[],
  credentialIds: number[] | undefined,
  columnPrefix = ""
): void {
  if (!credentialIds || credentialIds.length === 0) return;
  const col = `${columnPrefix}credential_id`;
  const placeholders = credentialIds.map(() => "?").join(",");
  conditions.push(`${col} IN (${placeholders})`);
  for (const id of credentialIds) values.push(id);
}

/** The day a real row counts on: the day it was made, or the month of its card bill. */
function bookDay(workspaceId: number, alias: string): string {
  const base = getBillingBase(workspaceId);
  return base === null ? `date(${alias}.date, 'localtime')` : `(${bookDaySql(alias, String(base))})`;
}

function resolveSortSql(sort: string | undefined): string {
  if (isTransactionSortField(sort)) {
    return TRANSACTION_SORT_SQL[sort];
  }
  return TRANSACTION_SORT_SQL.date;
}

const TRANSACTION_LIST_FROM = `
  FROM transactions t
  LEFT JOIN categories c ON t.category_id = c.id
  LEFT JOIN bank_credentials bc ON t.credential_id = bc.id`;

const TRANSACTION_LIST_SELECT = `
  SELECT t.*, c.name AS category_name, c.color AS category_color,
         bc.label AS account_label,
         (SELECT cb.label FROM bank_credentials cb WHERE cb.id = t.card_bill_credential_id) AS card_bill_label,
         (SELECT json_object('id', o.id, 'label', oc.label, 'credentialId', o.credential_id, 'manual', o.is_manual)
          FROM transactions o LEFT JOIN bank_credentials oc ON oc.id = o.credential_id
          WHERE o.id = t.transfer_of OR o.transfer_of = t.id LIMIT 1) AS transfer_json,
         (SELECT json_group_array(json_object('categoryId', s.category_id, 'name', sc.name, 'color', sc.color, 'amount', s.amount))
          FROM transaction_splits s JOIN categories sc ON sc.id = s.category_id
          WHERE s.transaction_id = t.id) AS splits_json,
         CASE WHEN ${countedRowSql()} THEN 1 ELSE 0 END AS is_counted
  ${TRANSACTION_LIST_FROM}`;

export function queryTransactions(
  workspaceId: number,
  params: QueryParams
): {
  transactions: TransactionWithCategory[];
  total: number;
  aggregates?: TransactionListAggregates;
} {
  const db = getDb();
  const { conditions, values } = listConditions(workspaceId, params);

  // Segment counts ignore the type filter, so capture the WHERE before it.
  const baseWhere = `WHERE ${conditions.join(" AND ")}`;
  const kindSql = kindFilterSql(params.kind ?? "all");
  if (kindSql) conditions.push(kindSql);

  const where = `WHERE ${conditions.join(" AND ")}`;

  const sortSql = resolveSortSql(params.sort);
  const sortOrder = params.order === "asc" ? "ASC" : "DESC";
  const limit = Math.min(params.limit ?? 50, 200);
  const offset = params.offset ?? 0;

  const countRow = db
    .prepare(`SELECT COUNT(*) as total FROM transactions t ${where}`)
    .get(...values) as { total: number };

  const rows = db
    .prepare(
      `${TRANSACTION_LIST_SELECT}
       ${where}
       ORDER BY ${sortSql} ${sortOrder}, t.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...values, limit, offset);

  return {
    transactions: rows.map(mapTransactionRow),
    total: countRow.total,
    aggregates: params.withAggregates
      ? queryListAggregates(baseWhere, where, values)
      : undefined,
  };
}

/** What the list is filtered to, apart from its type filter. */
function listConditions(workspaceId: number, params: QueryParams): { conditions: string[]; values: (string | number)[] } {
  const conditions: string[] = ["t.workspace_id = ?"];
  const values: (string | number)[] = [workspaceId];

  const day = params.byPurchaseDay ? "date(t.date, 'localtime')" : bookDay(workspaceId, "t");
  if (params.from) {
    conditions.push(`${day} >= ?`);
    values.push(params.from);
  }
  if (params.to) {
    conditions.push(`${day} <= ?`);
    values.push(params.to);
  }
  if (params.search) {
    conditions.push(
      "(t.description LIKE ? OR t.memo LIKE ? OR t.display_name LIKE ? OR t.note LIKE ?)"
    );
    const term = `%${params.search}%`;
    values.push(term, term, term, term);
  }
  if (params.categoryIds && params.categoryIds.length > 0) {
    const placeholders = params.categoryIds.map(() => "?").join(",");
    // Rows with no category yet, picked next to (or instead of) real ones.
    const uncategorized = params.categoryIds.includes(UNCATEGORIZED_ID)
      ? "(t.category_id IS NULL AND t.kind != 'transfer') OR "
      : "";
    // A split row belongs to every category it has a share in.
    conditions.push(
      `(${uncategorized}t.category_id IN (${placeholders})
        OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id AND s.category_id IN (${placeholders})))`
    );
    values.push(...params.categoryIds, ...params.categoryIds);
  } else if (params.category !== undefined) {
    conditions.push(
      "(t.category_id = ? OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id AND s.category_id = ?))"
    );
    values.push(params.category, params.category);
  }
  if (params.provider) {
    conditions.push("t.provider = ?");
    values.push(params.provider);
  }
  const credentialIds =
    params.credentialIds && params.credentialIds.length > 0
      ? params.credentialIds
      : params.credentialId != null
        ? [params.credentialId]
        : undefined;
  appendCredentialIdsFilter(conditions, values, credentialIds, "t.");
  appendAccountKeysFilter(conditions, values, params.accounts, "t.");
  if (params.reviewOnly) {
    conditions.push("t.needs_review = 1 AND t.status = 'completed' AND t.is_excluded = 0");
  }
  // The budget scope (bank bundles) narrows the list like every total.
  conditions.push(scopeSql("t"));
  return { conditions, values };
}

/** The rows behind one of the totals above the list (see queryListAggregates). `amount` is each one's part. */
export function listTotalRows(
  workspaceId: number,
  params: QueryParams,
  total: "spent" | "income" | "notCounted"
): { id: number; amount: number }[] {
  const { conditions, values } = listConditions(workspaceId, params);
  const counted = countedRowSql();
  const only = {
    spent: `${counted} AND t.kind = 'expense'`,
    income: `${counted} AND t.kind = 'income'`,
    notCounted: `NOT ${counted} AND t.charged_amount < 0`,
  }[total];
  return getDb()
    .prepare(
      `SELECT t.id, ${total === "income" ? "" : "-"}t.charged_amount AS amount FROM transactions t
       WHERE ${conditions.join(" AND ")} AND t.status = 'completed' AND ${only}`
    )
    .all(...values) as { id: number; amount: number }[];
}

function queryListAggregates(
  baseWhere: string,
  where: string,
  values: (string | number)[]
): TransactionListAggregates {
  const db = getDb();
  const counted = countedRowSql();
  // Totals follow Home (completed rows only); counts include pending rows
  // because they are listed too.
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS allCount,
              COALESCE(SUM(CASE WHEN ${counted} AND t.kind = 'expense' THEN 1 ELSE 0 END), 0) AS spendingCount,
              COALESCE(SUM(CASE WHEN ${counted} AND t.kind = 'income' THEN 1 ELSE 0 END), 0) AS incomeCount,
              COALESCE(SUM(CASE WHEN NOT ${counted} THEN 1 ELSE 0 END), 0) AS notCountedCount,
              COALESCE(SUM(CASE WHEN t.status = 'completed' AND ${counted} AND t.kind = 'expense' THEN -t.charged_amount ELSE 0 END), 0) AS spent,
              COALESCE(SUM(CASE WHEN t.status = 'completed' AND ${counted} AND t.kind = 'income' THEN t.charged_amount ELSE 0 END), 0) AS income,
              COALESCE(SUM(CASE WHEN t.status = 'completed' AND NOT ${counted} AND t.charged_amount < 0 THEN -t.charged_amount ELSE 0 END), 0) AS notCounted
       FROM transactions t
       ${baseWhere}`
    )
    .get(...values) as {
    allCount: number;
    spendingCount: number;
    incomeCount: number;
    notCountedCount: number;
    spent: number;
    income: number;
    notCounted: number;
  };

  // Day headers sum the rows shown under them, pending included.
  const days = db
    .prepare(
      `SELECT t.date AS date,
              COALESCE(SUM(CASE WHEN ${counted} AND t.kind = 'expense' THEN -t.charged_amount ELSE 0 END), 0) AS spent,
              COALESCE(SUM(CASE WHEN ${counted} AND t.kind = 'income' THEN t.charged_amount ELSE 0 END), 0) AS income,
              COALESCE(SUM(CASE WHEN NOT ${counted} AND t.charged_amount < 0 THEN -t.charged_amount ELSE 0 END), 0) AS notCounted
       FROM transactions t
       ${where}
       GROUP BY t.date`
    )
    .all(...values) as TransactionListAggregates["days"];

  return {
    counts: {
      all: totals.allCount,
      spending: totals.spendingCount,
      income: totals.incomeCount,
      notCounted: totals.notCountedCount,
    },
    spent: totals.spent,
    income: totals.income,
    notCounted: totals.notCounted,
    days,
  };
}

export function getUncategorizedTransactionIds(workspaceId: number): number[] {
  const rows = getDb()
    .prepare(
      "SELECT id FROM transactions WHERE workspace_id = ? AND category_id IS NULL AND kind != 'transfer' AND is_excluded = 0 ORDER BY date DESC"
    )
    .all(workspaceId) as { id: number }[];
  return rows.map((r) => r.id);
}

export function getUncategorizedIdsByKind(
  workspaceId: number,
  kind: "expense" | "income"
): number[] {
  const rows = getDb()
    .prepare(
      "SELECT id FROM transactions WHERE workspace_id = ? AND category_id IS NULL AND kind = ? AND is_excluded = 0 ORDER BY date DESC"
    )
    .all(workspaceId, kind) as { id: number }[];
  return rows.map((r) => r.id);
}

export function getTransactionsForCategorization(
  workspaceId: number,
  ids: number[]
): { id: number; description: string; chargedAmount: number; originalCurrency: string; memo: string | null }[] {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => "?").join(",");
  return getDb()
    .prepare(
      `SELECT id, description, charged_amount as chargedAmount,
              original_currency as originalCurrency, memo
       FROM transactions WHERE workspace_id = ? AND id IN (${placeholders})`
    )
    .all(workspaceId, ...ids) as { id: number; description: string; chargedAmount: number; originalCurrency: string; memo: string | null }[];
}

export function updateTransactionCategory(
  workspaceId: number,
  id: number,
  categoryId: number,
  source: "ai" | "user"
): void {
  getDb()
    .prepare(
      `UPDATE transactions
       SET category_id = ?, category_source = ?, updated_at = datetime('now')
       WHERE workspace_id = ? AND id = ?`
    )
    .run(categoryId, source, workspaceId, id);
}

export function batchUpdateCategories(
  workspaceId: number,
  updates: { id: number; categoryId: number; aiConfidence?: number | null }[]
): void {
  const db = getDb();
  const stmt = db.prepare(
    `UPDATE transactions
     SET category_id = ?, category_source = 'ai', ai_confidence = ?, updated_at = datetime('now')
     WHERE workspace_id = ? AND id = ? AND category_source IS NOT 'user'`
  );

  db.transaction(() => {
    for (const { id, categoryId, aiConfidence } of updates) {
      stmt.run(categoryId, aiConfidence ?? null, workspaceId, id);
    }
  })();
}


/*
 * Spending is what the 'expense' rows add up to, sign and all. A refund on a
 * card is an expense row with a plus: it lowers the total. Taking ABS() of
 * each row would count money that came back as money spent once more.
 */
export function getMonthlySummary(
  workspaceId: number,
  months: number
): MonthlySummary[] {
  return getDb()
    .prepare(
      `SELECT strftime('%Y-%m', date, 'localtime') as month,
              SUM(-charged_amount) as amount
       FROM spend_rows
       WHERE workspace_id = ?
         AND date(date, 'localtime') >= date('now', 'localtime', 'start of month', '-' || ? || ' months')
         AND status = 'completed'
         AND kind = 'expense'
         AND ${countedSql()}
       GROUP BY month
       ORDER BY month ASC`
    )
    .all(workspaceId, months) as MonthlySummary[];
}

export function getTopMerchants(
  workspaceId: number,
  from: string,
  to: string,
  limit = 10
): MerchantSummary[] {
  return getDb()
    .prepare(
      `SELECT description as name,
              SUM(-charged_amount) as amount,
              COUNT(DISTINCT id) as count
       FROM spend_rows
       WHERE workspace_id = ? AND date(date, 'localtime') >= ? AND date(date, 'localtime') <= ? AND status = 'completed' AND kind = 'expense'
         AND ${countedSql()}
       GROUP BY description
       HAVING amount > 0
       ORDER BY amount DESC
       LIMIT ?`
    )
    .all(workspaceId, from, to, limit) as MerchantSummary[];
}

export function getCategoryBreakdown(
  workspaceId: number,
  from: string,
  to: string
): CategoryBreakdown[] {
  return getDb()
    .prepare(
      `SELECT
         COALESCE(t.category_id, 0) as categoryId,
         COALESCE(c.name, 'Uncategorized') as name,
         COALESCE(c.color, '#9AA4B2') as color,
         SUM(-t.charged_amount) as amount,
         COUNT(*) as count
       FROM spend_rows t
       LEFT JOIN categories c ON t.category_id = c.id
       WHERE t.workspace_id = ? AND date(t.date, 'localtime') >= ? AND date(t.date, 'localtime') <= ? AND t.status = 'completed' AND t.kind = 'expense'
         AND ${countedSql("t")}
       GROUP BY t.category_id
       ORDER BY amount DESC`
    )
    .all(workspaceId, from, to) as CategoryBreakdown[];
}

export interface CategorySpend {
  categoryId: number;
  amount: number;
  count: number;
}

export function getCategorySpendInRange(
  workspaceId: number,
  from: string,
  to: string
): CategorySpend[] {
  return getDb()
    .prepare(
      `SELECT category_id as categoryId,
              SUM(-charged_amount) as amount,
              COUNT(*) as count
       FROM spend_rows
       WHERE workspace_id = ? AND date(date, 'localtime') >= ? AND date(date, 'localtime') <= ? AND status = 'completed' AND kind = 'expense' AND category_id IS NOT NULL
         AND ${countedSql()}
       GROUP BY category_id`
    )
    .all(workspaceId, from, to) as CategorySpend[];
}

export interface DailyTotal {
  /** Local day, YYYY-MM-DD. */
  day: string;
  categoryId: number | null;
  spent: number;
  /** The part of `spent` marked one-time. */
  oneTime: number;
  income: number;
}

/**
 * Money out and in per day and category, counted the way getPeriodTotal and
 * getIncomeTotal count it. One pass over the range; the caller adds days up
 * into weeks or months.
 */
export function getDailyTotals(workspaceId: number, from: string, to: string): DailyTotal[] {
  return getDb()
    .prepare(
      `SELECT date(date, 'localtime') as day, category_id as categoryId,
              SUM(CASE WHEN kind = 'expense' THEN -charged_amount ELSE 0 END) as spent,
              SUM(CASE WHEN kind = 'expense' AND one_time = 1 THEN -charged_amount ELSE 0 END) as oneTime,
              SUM(CASE WHEN kind = 'income' THEN charged_amount ELSE 0 END) as income
       FROM spend_rows
       WHERE workspace_id = ? AND date(date, 'localtime') >= ? AND date(date, 'localtime') <= ? AND status = 'completed'
         AND ${countedSql()}
       GROUP BY 1, 2`
    )
    .all(workspaceId, from, to) as DailyTotal[];
}

export interface CategoryTopMerchant {
  categoryId: number;
  merchant: string;
  amount: number;
}

export function getTopMerchantPerCategory(
  workspaceId: number,
  from: string,
  to: string
): CategoryTopMerchant[] {
  return getDb()
    .prepare(
      `SELECT category_id as categoryId, description as merchant, amount
       FROM (
         SELECT category_id, description, SUM(-charged_amount) as amount,
                ROW_NUMBER() OVER (PARTITION BY category_id ORDER BY SUM(-charged_amount) DESC) as rn
         FROM spend_rows
         WHERE workspace_id = ? AND date(date, 'localtime') >= ? AND date(date, 'localtime') <= ? AND status = 'completed' AND kind = 'expense' AND category_id IS NOT NULL
           AND ${countedSql()}
         GROUP BY category_id, description
       )
       WHERE rn = 1`
    )
    .all(workspaceId, from, to) as CategoryTopMerchant[];
}

export interface DailySpendPoint {
  date: string;
  amount: number;
}

export function getCategorySpendByDay(
  workspaceId: number,
  categoryId: number,
  from: string,
  to: string
): DailySpendPoint[] {
  return getDb()
    .prepare(
      `WITH RECURSIVE days(d) AS (
         SELECT date(?)
         UNION ALL
         SELECT date(d, '+1 day') FROM days WHERE d < date(?)
       )
       SELECT days.d as date,
              COALESCE(SUM(-t.charged_amount), 0) as amount
       FROM days
       LEFT JOIN spend_rows t
         ON date(t.date, 'localtime') = days.d
         AND t.workspace_id = ?
         AND t.category_id = ?
         AND t.kind = 'expense'
         AND t.status = 'completed'
         AND t.is_excluded = 0
         AND ${scopeSql("t")}
       GROUP BY days.d
       ORDER BY days.d ASC`
    )
    .all(from, to, workspaceId, categoryId) as DailySpendPoint[];
}

export interface TopMerchantForCategory {
  merchant: string;
  amount: number;
  count: number;
}

export function getTopMerchantsForCategory(
  workspaceId: number,
  categoryId: number,
  from: string,
  to: string,
  limit = 8
): TopMerchantForCategory[] {
  return getDb()
    .prepare(
      `SELECT description as merchant,
              SUM(-charged_amount) as amount,
              COUNT(*) as count
       FROM spend_rows
       WHERE workspace_id = ? AND category_id = ?
         AND date(date, 'localtime') >= ? AND date(date, 'localtime') <= ?
         AND status = 'completed'
         AND kind = 'expense'
         AND is_excluded = 0
         AND ${scopeSql()}
       GROUP BY description
       HAVING amount > 0
       ORDER BY amount DESC
       LIMIT ?`
    )
    .all(workspaceId, categoryId, from, to, limit) as TopMerchantForCategory[];
}

export function getPeriodTotal(
  workspaceId: number,
  from: string,
  to: string
): number {
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(-charged_amount), 0) as total
       FROM spend_rows
       WHERE workspace_id = ? AND date(date, 'localtime') >= ? AND date(date, 'localtime') <= ? AND status = 'completed' AND kind = 'expense'
         AND ${countedSql()}`
    )
    .get(workspaceId, from, to) as { total: number };
  return row.total;
}

/** Money in for a range, counted the same way as the Transactions page's income. */
export function getIncomeTotal(workspaceId: number, from: string, to: string): number {
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(charged_amount), 0) as total
       FROM spend_rows
       WHERE workspace_id = ? AND date(date, 'localtime') >= ? AND date(date, 'localtime') <= ?
         AND status = 'completed' AND kind = 'income'
         AND ${countedSql()}`
    )
    .get(workspaceId, from, to) as { total: number };
  return row.total;
}

export function getPeriodCount(
  workspaceId: number,
  from: string,
  to: string
): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(DISTINCT id) as count
       FROM spend_rows
       WHERE workspace_id = ? AND date(date, 'localtime') >= ? AND date(date, 'localtime') <= ? AND status = 'completed' AND kind = 'expense'
         AND ${countedSql()}`
    )
    .get(workspaceId, from, to) as { count: number };
  return row.count;
}

interface TransactionRow {
  id: number;
  account_number: string;
  date: string;
  processed_date: string;
  original_amount: number;
  original_currency: string;
  charged_amount: number;
  charged_currency: string | null;
  description: string;
  memo: string | null;
  display_name?: string | null;
  note?: string | null;
  type: string;
  status: string;
  identifier: string | null;
  installment_number: number | null;
  installment_total: number | null;
  category_id: number | null;
  category_source: string | null;
  ai_confidence: number | null;
  provider: string;
  credential_id: number | null;
  sync_run_id: number;
  kind: string;
  needs_review: number;
  is_excluded: number;
  charged_estimated?: number | null;
  charged_by_user?: number | null;
  spread_months?: number | null;
  one_time?: number | null;
  created_at: string;
  updated_at: string;
  category_name?: string | null;
  category_color?: string | null;
  account_label?: string | null;
  card_bill_label?: string | null;
  card_bill_accounts?: string | null;
  is_counted?: number | null;
  is_manual?: number | null;
  transfer_json?: string | null;
  splits_json?: string | null;
}

function mapTransfer(json: string | null | undefined): TransactionWithCategory["transfer"] {
  if (!json) return undefined;
  const o = JSON.parse(json) as { id: number; label: string | null; credentialId: number | null; manual: number };
  return { transactionId: o.id, accountLabel: o.label, credentialId: o.credentialId, fromBank: o.manual === 0 };
}

function mapSplits(json: string | null | undefined): TransactionSplit[] {
  return json ? (JSON.parse(json) as TransactionSplit[]) : [];
}

/** "CAL ••4321" for one card, just "CAL" when one debit paid several. */
function cardBillLabel(
  label: string | null | undefined,
  accounts: string | null | undefined
): string | null {
  if (!label) return null;
  const list = (accounts ?? "").split(",").filter(Boolean);
  return list.length === 1 ? `${label} ••${list[0].slice(-4)}` : label;
}

function mapTransactionRow(row: unknown): TransactionWithCategory {
  const r = row as TransactionRow;
  const transfer = mapTransfer(r.transfer_json);
  const splits = mapSplits(r.splits_json);
  return {
    id: r.id,
    accountNumber: r.account_number,
    date: r.date,
    processedDate: r.processed_date,
    originalAmount: r.original_amount,
    originalCurrency: normalizeCurrency(r.original_currency),
    chargedAmount: r.charged_amount,
    chargedCurrency: r.charged_currency == null ? null : normalizeCurrency(r.charged_currency),
    description: r.description,
    memo: r.memo,
    displayName: r.display_name ?? null,
    note: r.note ?? null,
    type: r.type as "normal" | "installments",
    status: r.status as "completed" | "pending",
    identifier: r.identifier,
    installmentNumber: r.installment_number,
    installmentTotal: r.installment_total,
    categoryId: r.category_id,
    categorySource: r.category_source as "ai" | "user" | null,
    aiConfidence: r.ai_confidence,
    provider: r.provider,
    credentialId: r.credential_id ?? null,
    accountLabel: r.account_label ?? null,
    cardBillLabel: cardBillLabel(r.card_bill_label, r.card_bill_accounts),
    syncRunId: r.sync_run_id,
    kind: r.kind as "expense" | "income" | "transfer",
    needsReview: r.needs_review === 1,
    isExcluded: r.is_excluded === 1,
    chargedEstimated: r.charged_estimated === 1,
    chargedByUser: r.charged_by_user === 1,
    ...(r.spread_months != null && r.spread_months >= 2 ? { spreadMonths: r.spread_months } : {}),
    ...(r.one_time === 1 ? { isOneTime: true } : {}),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    categoryName: r.category_name ?? null,
    categoryColor: r.category_color ?? null,
    ...(r.is_counted != null ? { isCounted: r.is_counted === 1 } : {}),
    ...(r.is_manual === 1 ? { isManual: true, autoDescription: r.identifier === "auto" } : {}),
    ...(transfer ? { transfer } : {}),
    ...(splits.length > 0 ? { splits } : {}),
  };
}

const HISTORY_ROW_LIMIT = 500;

/**
 * The payment history sheet: the installment plan this row belongs to (if
 * any) and every row with the same merchant name, counting names that differ
 * only by a running reference such as a check number. Workspace-wide, so bank
 * bundles don't hide earlier payments made from another account.
 */
export function getTransactionHistory(
  workspaceId: number,
  id: number
): TransactionHistory | null {
  const db = getDb();
  const row = db
    .prepare(`${TRANSACTION_LIST_SELECT} WHERE t.workspace_id = ? AND t.id = ?`)
    .get(workspaceId, id);
  if (!row) return null;
  const transaction = mapTransactionRow(row);

  const descriptions = seriesDescriptions(workspaceId, transaction.description);
  const inList = descriptions.map(() => "?").join(", ");
  const merchantRows = db
    .prepare(
      `${TRANSACTION_LIST_SELECT}
       WHERE t.workspace_id = ? AND t.description IN (${inList})
       ORDER BY t.date DESC, t.id DESC
       LIMIT ?`
    )
    .all(workspaceId, ...descriptions, HISTORY_ROW_LIMIT)
    .map(mapTransactionRow);
  const { count } = db
    .prepare(
      `SELECT COUNT(*) AS count FROM transactions WHERE workspace_id = ? AND description IN (${inList})`
    )
    .get(workspaceId, ...descriptions) as { count: number };

  return {
    transaction,
    plan: transaction.type === "installments" ? getInstallmentPlan(workspaceId, transaction) : null,
    merchant: { transactions: merchantRows, count },
  };
}

/** This description plus any that differ from it only by a running reference. */
function seriesDescriptions(workspaceId: number, description: string): string[] {
  if (!mayHaveSeries(description)) return [description];
  const all = getDb()
    .prepare("SELECT DISTINCT description FROM transactions WHERE workspace_id = ?")
    .pluck()
    .all(workspaceId) as string[];
  const matches = all.filter((d) => d !== description && isSameSeries(description, d));
  // SQLite caps bound parameters; a series this long is not a payee anyway.
  return [description, ...matches.slice(0, 500)];
}

/**
 * Banks report each installment as its own row. The rows of one purchase share
 * the card, merchant name and full purchase amount; their dates move month to
 * month, so the date can't be part of the match.
 */
function getInstallmentPlan(
  workspaceId: number,
  txn: TransactionWithCategory
): InstallmentPlan | null {
  const db = getDb();
  // Opened from either side: the purchase (money out) or its refund (money in).
  const purchaseOriginal = txn.chargedAmount < 0 ? txn.originalAmount : -txn.originalAmount;
  const refundRow = db
    .prepare(
      `${TRANSACTION_LIST_SELECT}
       WHERE t.workspace_id = ? AND t.type = 'installments' AND t.credential_id IS ?
         AND t.account_number = ? AND t.original_amount = ? AND t.charged_amount > 0
         AND (t.installment_total IS ? OR ? IS NULL OR t.installment_total IS NULL)
       ORDER BY t.date ASC LIMIT 1`
    )
    .get(workspaceId, txn.credentialId, txn.accountNumber, -purchaseOriginal, txn.installmentTotal, txn.installmentTotal);
  const refund = refundRow ? mapTransactionRow(refundRow) : null;
  let description = txn.description;
  if (txn.chargedAmount > 0) {
    const purchase = db
      .prepare(
        `SELECT description FROM transactions
         WHERE workspace_id = ? AND type = 'installments' AND credential_id IS ? AND account_number = ?
           AND original_amount = ? AND charged_amount < 0
         ORDER BY date ASC LIMIT 1`
      )
      .get(workspaceId, txn.credentialId, txn.accountNumber, purchaseOriginal) as { description: string } | undefined;
    if (!purchase) return null;
    description = purchase.description;
  }
  const payments = db
    .prepare(
      `${TRANSACTION_LIST_SELECT}
       WHERE t.workspace_id = ?
         AND t.type = 'installments'
         AND t.credential_id IS ?
         AND t.account_number = ?
         AND t.description = ?
         AND t.original_amount = ?
         AND (t.installment_total IS ? OR ? IS NULL OR t.installment_total IS NULL)
       ORDER BY t.processed_date ASC, t.installment_number ASC, t.id ASC`
    )
    .all(
      workspaceId,
      txn.credentialId,
      txn.accountNumber,
      description,
      purchaseOriginal,
      txn.installmentTotal,
      txn.installmentTotal
    )
    .map(mapTransactionRow);
  if (payments.length === 0) return null;

  const total = payments.reduce<number | null>(
    (max, p) => (p.installmentTotal && p.installmentTotal > (max ?? 0) ? p.installmentTotal : max),
    null
  );
  const numbered = payments.filter((p) => (p.installmentNumber ?? 0) > 0);
  const last = numbered.length > 0 ? numbered[numbered.length - 1] : payments[payments.length - 1];
  const paidCount = Math.max(
    payments.length,
    ...numbered.map((p) => p.installmentNumber as number)
  );
  const purchaseAmount = Math.abs(purchaseOriginal);
  const perPayment = Math.abs(last.chargedAmount);

  const upcoming: InstallmentPlan["upcoming"] = [];
  let remaining = 0;
  if (!refund && total !== null && paidCount < total && perPayment > 0) {
    const left = total - paidCount;
    // The first installment usually absorbs the rounding, so the rest of the
    // purchase is the better guess when it is in the right range.
    const byPurchase = purchaseAmount - perPayment * paidCount;
    remaining =
      byPurchase > perPayment * (left - 0.5) && byPurchase < perPayment * (left + 0.5)
        ? byPurchase
        : perPayment * left;
    const lastNumber = last.installmentNumber && last.installmentNumber > 0 ? last.installmentNumber : paidCount;
    for (let n = paidCount + 1; n <= total; n++) {
      // Charge dates, not purchase dates: banks move the purchase date a
      // month per installment, but the charge date is when money leaves.
      const date = new Date(last.processedDate);
      date.setMonth(date.getMonth() + (n - lastNumber));
      const amount = n === total ? remaining - perPayment * (left - 1) : perPayment;
      upcoming.push({ number: n, date: date.toISOString(), amount: Math.round(amount * 100) / 100 });
    }
  }

  return {
    total,
    purchaseAmount,
    currency: txn.originalCurrency,
    paidCount: total !== null ? Math.min(paidCount, total) : paidCount,
    payments,
    upcoming,
    remaining: Math.round(remaining * 100) / 100,
    refund: refund
      ? { date: refund.date, amount: Math.abs(refund.originalAmount), transactionId: refund.id }
      : null,
  };
}

export function setTransactionKind(
  workspaceId: number,
  id: number,
  kind: "expense" | "income" | "transfer"
): void {
  // A withdrawal sent to the wallet that turns out to be something else: its
  // deposit goes, and it isn't linked again.
  const linked = getDb()
    .prepare(
      `SELECT 1 FROM transactions t JOIN transactions d ON d.transfer_of = t.id
       WHERE t.workspace_id = ? AND t.id = ? AND t.is_manual = 0`
    )
    .get(workspaceId, id);
  if (linked && kind !== "transfer") unlinkFromWallet(id, true);
  getDb()
    .prepare(
      `UPDATE transactions
       SET kind = ?, updated_at = datetime('now')
       WHERE workspace_id = ? AND id = ?`
    )
    .run(kind, workspaceId, id);
}

/**
 * Trims, and turns blank into null so "no name" is one state. A name is one
 * line; a note keeps its line breaks.
 */
function cleanText(value: string | null | undefined, max: number, multiline = false): string | null {
  const raw = value ?? "";
  const v = (multiline ? raw.replace(/[ \t]+/g, " ") : raw.replace(/\s+/g, " ")).trim().slice(0, max);
  return v === "" ? null : v;
}

export const DISPLAY_NAME_MAX = 120;
export const NOTE_MAX = 1000;

/** Sets the user's name and/or note on rows. Fields left undefined are kept. */
export class SpreadError extends Error {}

/**
 * Count a payment in equal parts over `months` months, starting with the
 * month it was paid (a year of dog food paid up front), or in full again with
 * null. Card installments are already split by the bank, so they can't be.
 * Returns false when there's no such transaction.
 */
export function setTransactionSpread(workspaceId: number, id: number, months: number | null): boolean {
  const db = getDb();
  const row = db
    .prepare("SELECT type, kind FROM transactions WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, id) as { type: string; kind: string } | undefined;
  if (!row) return false;
  if (months !== null) {
    if (!Number.isInteger(months) || months < 2 || months > MAX_SPREAD_MONTHS) {
      throw new SpreadError(`Spread it over 2 to ${MAX_SPREAD_MONTHS} months.`);
    }
    if (row.type === "installments") {
      throw new SpreadError("Installments are already split by the card company.");
    }
    if (row.kind === "transfer") {
      throw new SpreadError("Transfers don't count as spending, so there's nothing to spread.");
    }
  }
  db.prepare(
    "UPDATE transactions SET spread_months = ?, updated_at = datetime('now') WHERE workspace_id = ? AND id = ?"
  ).run(months, workspaceId, id);
  return true;
}

/**
 * Marks an expense as one-time (a wedding, a new fridge), or back as usual.
 * It stays in every total and balance; only what the app learns as "usual"
 * (averages, forecasts, automatic budgets, insights) leaves it out.
 * Returns false when there's no such expense.
 */
export function setTransactionOneTime(workspaceId: number, id: number, oneTime: boolean): boolean {
  return (
    getDb()
      .prepare(
        `UPDATE transactions SET one_time = ?, updated_at = datetime('now')
         WHERE workspace_id = ? AND id = ? AND kind = 'expense'`
      )
      .run(oneTime ? 1 : 0, workspaceId, id).changes > 0
  );
}

export class ChargedAmountError extends Error {}

/**
 * The user's own shekel amount for a foreign purchase (a positive number;
 * the sign follows the transaction), or null to go back to the automatic one.
 * Returns false when there's no such transaction.
 */
export function setChargedAmount(workspaceId: number, id: number, amount: number | null): boolean {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT original_currency, original_amount, charged_amount, charged_estimated, charged_by_user,
              charged_auto, charged_auto_estimated
       FROM transactions WHERE workspace_id = ? AND id = ?`
    )
    .get(workspaceId, id) as
    | {
        original_currency: string;
        original_amount: number;
        charged_amount: number;
        charged_estimated: number;
        charged_by_user: number;
        charged_auto: number | null;
        charged_auto_estimated: number | null;
      }
    | undefined;
  if (!row) return false;

  if (amount === null) {
    if (row.charged_by_user !== 1) return true;
    db.prepare(
      `UPDATE transactions
       SET charged_amount = ?, charged_estimated = ?, charged_by_user = 0,
           charged_auto = NULL, charged_auto_estimated = NULL, updated_at = datetime('now')
       WHERE id = ?`
    ).run(row.charged_auto ?? row.charged_amount, row.charged_auto_estimated ?? 0, id);
    // An estimate gets today's rate again.
    if ((row.charged_auto_estimated ?? 0) === 1) refreshEstimatedCharges(db);
    return true;
  }

  if (normalizeCurrency(row.original_currency) === "ILS") {
    throw new ChargedAmountError("Only purchases in another currency can have their shekel amount set.");
  }
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) {
    throw new ChargedAmountError("Enter an amount above zero.");
  }
  const sign = (row.charged_amount || row.original_amount) > 0 ? 1 : -1;
  const value = sign * (Math.round(amount * 100) / 100);
  db.prepare(
    `UPDATE transactions
     SET charged_amount = ?, charged_estimated = 0, charged_by_user = 1,
         charged_auto = CASE WHEN charged_by_user = 1 THEN charged_auto ELSE charged_amount END,
         charged_auto_estimated = CASE WHEN charged_by_user = 1 THEN charged_auto_estimated ELSE charged_estimated END,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(value, id);
  return true;
}

export function setTransactionText(
  workspaceId: number,
  ids: number[],
  fields: { displayName?: string | null; note?: string | null }
): number {
  const sets: string[] = [];
  const values: (string | null)[] = [];
  if (fields.displayName !== undefined) {
    sets.push("display_name = ?");
    values.push(cleanText(fields.displayName, DISPLAY_NAME_MAX));
  }
  if (fields.note !== undefined) {
    sets.push("note = ?");
    values.push(cleanText(fields.note, NOTE_MAX, true));
  }
  if (sets.length === 0 || ids.length === 0) return 0;
  const stmt = getDb().prepare(
    `UPDATE transactions SET ${sets.join(", ")}, updated_at = datetime('now')
     WHERE workspace_id = ? AND id = ?`
  );
  let changed = 0;
  getDb().transaction(() => {
    for (const id of ids) changed += stmt.run(...values, workspaceId, id).changes;
  })();
  return changed;
}

export function setTransactionNeedsReview(
  workspaceId: number,
  id: number,
  value: boolean
): void {
  getDb()
    .prepare(
      `UPDATE transactions
       SET needs_review = ?, updated_at = datetime('now')
       WHERE workspace_id = ? AND id = ?`
    )
    .run(value ? 1 : 0, workspaceId, id);
}

interface TransactionContext {
  id: number;
  description: string;
  categoryId: number | null;
  categorySource: "ai" | "user" | null;
  kind: "expense" | "income" | "transfer";
  provider: string;
}

export function getTransactionContext(
  workspaceId: number,
  id: number
): TransactionContext | null {
  const row = getDb()
    .prepare(
      `SELECT id, description, category_id as categoryId,
              category_source as categorySource, kind, provider
       FROM transactions WHERE workspace_id = ? AND id = ?`
    )
    .get(workspaceId, id) as TransactionContext | undefined;
  return row ?? null;
}

export function batchSetNeedsReview(
  workspaceId: number,
  updates: { id: number; needsReview: boolean }[]
): void {
  if (updates.length === 0) return;
  const db = getDb();
  const stmt = db.prepare(
    `UPDATE transactions
     SET needs_review = ?, updated_at = datetime('now')
     WHERE workspace_id = ? AND id = ?`
  );
  db.transaction(() => {
    for (const { id, needsReview } of updates) {
      stmt.run(needsReview ? 1 : 0, workspaceId, id);
    }
  })();
}

export interface NeedsReviewCount {
  categoryId: number;
  count: number;
}

export interface TransactionsSummary {
  income: {
    total: number;
    count: number;
    largest: TransactionWithCategory | null;
  };
  expense: {
    total: number;
    count: number;
    largest: TransactionWithCategory | null;
  };
  net: number;
  /** Outflows left out of `expense`: card bills, own-account transfers, excluded rows. */
  notCounted: { total: number; count: number };
  topMerchants: { description: string; total: number; count: number }[];
  pendingReviewCount: number;
  /** Rows with no category at all: what AI categorization works on. */
  uncategorizedCount: number;
}

export interface TransactionsSummaryParams {
  /** @deprecated Use credentialIds */
  credentialId?: number;
  credentialIds?: number[];
  /** Account keys: "12" for a whole login, "12:4321" for one card under it. */
  accounts?: string[];
  /** Read from/to as the day of purchase, even when months close on the card bill. */
  byPurchaseDay?: boolean;
}

/**
 * Payments spread over months (spread_months) that were paid outside the
 * range but have a monthly part inside it. A category's month lists them next
 * to that month's own transactions, so its total can be traced back.
 */
export function getSpreadTransactionsCovering(
  workspaceId: number,
  categoryIds: number[],
  from: string,
  to: string
): TransactionWithCategory[] {
  if (categoryIds.length === 0) return [];
  const placeholders = categoryIds.map(() => "?").join(",");
  const rows = getDb()
    .prepare(
      `${TRANSACTION_LIST_SELECT}
       WHERE t.workspace_id = ? AND t.spread_months >= 2 AND t.category_id IN (${placeholders})
         AND ${scopeSql("t")}
         AND NOT (${bookDay(workspaceId, "t")} BETWEEN ? AND ?)
         AND EXISTS (
           SELECT 1 FROM spend_rows s
           WHERE s.id = t.id AND date(s.date, 'localtime') BETWEEN ? AND ?
         )
       ORDER BY t.date DESC, t.id DESC`
    )
    .all(workspaceId, ...categoryIds, from, to, from, to);
  return rows.map(mapTransactionRow);
}

export function getTransactionsSummary(
  workspaceId: number,
  from: string,
  to: string,
  params: TransactionsSummaryParams = {}
): TransactionsSummary {
  const db = getDb();
  const view = params.byPurchaseDay ? "spend_rows_made" : "spend_rows";
  const dayOf = (alias: string) =>
    params.byPurchaseDay ? `date(${alias}.date, 'localtime')` : bookDay(workspaceId, alias);
  const baseConditions = [
    "workspace_id = ?",
    "date(date, 'localtime') >= ?",
    "date(date, 'localtime') <= ?",
    "status = 'completed'",
    // Card bill payments and not-counted rows would double count spending
    // already itemized on the card statement. Match Home's totals.
    "kind != 'transfer'",
    countedSql(),
  ];
  const baseValues: (string | number)[] = [workspaceId, from, to];
  const summaryCredentialIds =
    params.credentialIds && params.credentialIds.length > 0
      ? params.credentialIds
      : params.credentialId != null
        ? [params.credentialId]
        : undefined;
  appendCredentialIdsFilter(baseConditions, baseValues, summaryCredentialIds);
  appendAccountKeysFilter(baseConditions, baseValues, params.accounts);
  const baseWhere = baseConditions.join(" AND ");

  const incomeAgg = db
    .prepare(
      `SELECT COALESCE(SUM(charged_amount), 0) as total, COUNT(DISTINCT id) as count
       FROM ${view}
       WHERE ${baseWhere} AND kind = 'income'`
    )
    .get(...baseValues) as { total: number; count: number };

  const expenseAgg = db
    .prepare(
      `SELECT COALESCE(SUM(-charged_amount), 0) as total, COUNT(DISTINCT id) as count
       FROM ${view}
       WHERE ${baseWhere} AND kind = 'expense'`
    )
    .get(...baseValues) as { total: number; count: number };

  const pickLargest = (sign: "income" | "expense"): TransactionWithCategory | null => {
    const tConditions = [
      "t.workspace_id = ?",
      `${dayOf("t")} >= ?`,
      `${dayOf("t")} <= ?`,
      "t.status = 'completed'",
      "t.kind != 'transfer'",
      countedSql("t"),
      `t.kind = '${sign}'`,
    ];
    const tValues: (string | number)[] = [workspaceId, from, to];
    appendCredentialIdsFilter(tConditions, tValues, summaryCredentialIds, "t.");
    appendAccountKeysFilter(tConditions, tValues, params.accounts, "t.");
    const row = db
      .prepare(
        `${TRANSACTION_LIST_SELECT}
         WHERE ${tConditions.join(" AND ")}
         ORDER BY t.charged_amount ${sign === "income" ? "DESC" : "ASC"}, t.id DESC
         LIMIT 1`
      )
      .get(...tValues);
    return row ? mapTransactionRow(row) : null;
  };

  const topMerchantsRows = db
    .prepare(
      `SELECT description,
              SUM(-charged_amount) as total,
              COUNT(DISTINCT id) as count
       FROM ${view}
       WHERE ${baseWhere} AND kind = 'expense'
       GROUP BY description
       ORDER BY total DESC
       LIMIT 5`
    )
    .all(...baseValues) as { description: string; total: number; count: number }[];

  const notCountedConditions = [
    "workspace_id = ?",
    `${dayOf("transactions")} >= ?`,
    `${dayOf("transactions")} <= ?`,
    "status = 'completed'",
    "charged_amount < 0",
    `(kind = 'transfer' OR ${notCountedSql()})`,
    scopeSql(),
  ];
  const notCountedValues: (string | number)[] = [workspaceId, from, to];
  appendCredentialIdsFilter(notCountedConditions, notCountedValues, summaryCredentialIds);
  appendAccountKeysFilter(notCountedConditions, notCountedValues, params.accounts);
  const notCountedAgg = db
    .prepare(
      `SELECT COALESCE(SUM(ABS(charged_amount)), 0) as total, COUNT(*) as count
       FROM transactions
       WHERE ${notCountedConditions.join(" AND ")}`
    )
    .get(...notCountedValues) as { total: number; count: number };

  return {
    income: {
      total: incomeAgg.total,
      count: incomeAgg.count,
      largest: pickLargest("income"),
    },
    expense: {
      total: expenseAgg.total,
      count: expenseAgg.count,
      largest: pickLargest("expense"),
    },
    net: incomeAgg.total - expenseAgg.total,
    notCounted: notCountedAgg,
    topMerchants: topMerchantsRows,
    // The review queue isn't scoped to a month or account: Home and
    // Transactions must show the same number.
    pendingReviewCount: countReviewQueue(workspaceId),
    uncategorizedCount: countUncategorized(workspaceId),
  };
}

/** Rows AI categorization would pick up. Workspace-wide like the review queue. */
export function countUncategorized(workspaceId: number): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) as count FROM transactions
       WHERE workspace_id = ? AND category_id IS NULL AND kind != 'transfer'
         AND status = 'completed' AND is_excluded = 0`
    )
    .get(workspaceId) as { count: number };
  return row.count;
}

/** Transactions waiting in the review queue. Single source for every badge. */
export function countReviewQueue(workspaceId: number): number {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) as count FROM transactions
       WHERE workspace_id = ? AND needs_review = 1 AND status = 'completed'
         AND is_excluded = 0`
    )
    .get(workspaceId) as { count: number };
  return row.count;
}

export function getNeedsReviewCountByCategory(
  workspaceId: number,
  from: string,
  to: string
): NeedsReviewCount[] {
  const day = bookDay(workspaceId, "transactions");
  return getDb()
    .prepare(
      `SELECT category_id as categoryId, COUNT(*) as count
       FROM transactions
       WHERE workspace_id = ? AND ${day} >= ? AND ${day} <= ?
         AND status = 'completed'
         AND kind = 'expense'
         AND needs_review = 1
         AND ${scopeSql()}
         AND category_id IS NOT NULL
       GROUP BY category_id`
    )
    .all(workspaceId, from, to) as NeedsReviewCount[];
}
