import "server-only";

import { getDb } from "../db";
import { countedSql, notCountedSql } from "../db/queries/counted";
import { listTotalRows } from "../db/queries/transactions";
import { onAssetSql, savingSideSql } from "../lib/asset-value";
import { scopeSql } from "../lib/scope";
import type { BreakdownReason, BreakdownRow, BreakdownRows, CyclePart } from "@/lib/breakdown-types";
import type { TransactionListParams } from "../lib/transaction-list-params";
import { toISODay } from "@/lib/period";
import { depositRows } from "./assets";
import { statementRows } from "./bills";
import { cycleRows, leftOtherRows } from "./cash";
import { loadInsightRows } from "./data";
import { buildMerchantKeys } from "./merchant";
import { waitsForBill } from "./plans";
import { feesSince, isFee, isForeign } from "./signals";

/**
 * The rows behind a number. Each set asks the same question as the number it
 * explains, through the same functions wherever there is one, so the rows add
 * up to it. Amounts keep the number's sign: spending is positive.
 */

interface Part {
  id: number;
  amount: number;
  /** Which share of the row, when it's split between categories. */
  categoryId?: number | null;
  reason?: BreakdownReason;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Adds what the row is to how much of it counts. */
function describe(workspaceId: number, parts: Part[]): BreakdownRows {
  const total = round2(parts.reduce((s, p) => s + p.amount, 0));
  const ids = JSON.stringify([...new Set(parts.map((p) => p.id))]);
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.id, date(t.date, 'localtime') AS day, COALESCE(t.display_name, t.description) AS description,
              t.category_id AS categoryId, c.label AS accountLabel, t.provider, t.account_number AS accountNumber,
              t.installment_number AS installmentNumber, t.installment_total AS installmentTotal,
              t.spread_months AS spreadMonths, t.status = 'pending' AS pending
       FROM transactions t LEFT JOIN bank_credentials c ON c.id = t.credential_id
       WHERE t.workspace_id = ? AND t.id IN (SELECT value FROM json_each(?))`
    )
    .all(workspaceId, ids) as (Omit<BreakdownRow, "amount" | "pending" | "categoryName" | "categoryColor"> & { pending: number })[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const categories = new Map(
    (db.prepare("SELECT id, name, color FROM categories").all() as { id: number; name: string; color: string | null }[]).map((c) => [c.id, c])
  );
  const out: BreakdownRow[] = [];
  for (const p of parts) {
    const row = byId.get(p.id);
    if (!row) continue;
    const categoryId = p.categoryId === undefined ? row.categoryId : p.categoryId;
    const category = categoryId === null ? undefined : categories.get(categoryId);
    out.push({
      ...row,
      accountLabel: row.accountLabel?.trim() || null,
      pending: row.pending === 1,
      amount: round2(p.amount),
      categoryId,
      categoryName: category?.name ?? null,
      categoryColor: category?.color ?? null,
      ...(p.reason ? { reason: p.reason } : {}),
    });
  }
  return { total, rows: out.sort((a, b) => b.amount - a.amount || (a.day < b.day ? 1 : -1)) };
}

/** See getPeriodTotal and getIncomeTotal; for `whole`, computeRecap. */
export function countedRows(
  workspaceId: number,
  of: "spending" | "income",
  from: string,
  to: string,
  category: number[] | "none" | null,
  whole: boolean
): BreakdownRows {
  if (whole) {
    const kind = of === "spending" ? "expense" : "income";
    const sign = of === "spending" ? -1 : 1;
    const inCategory = (id: number | null) => category === null || (category === "none" ? id === null : id !== null && category.includes(id));
    return describe(
      workspaceId,
      loadInsightRows(workspaceId, new Date())
        .filter((r) => r.counted && r.kind === kind && r.status === "completed" && r.bookDay >= from && r.bookDay <= to && inCategory(r.categoryId))
        .map((r) => ({ id: r.id, amount: sign * r.amount }))
    );
  }
  const only =
    category === null ? "" : category === "none" ? "AND category_id IS NULL" : "AND category_id IN (SELECT value FROM json_each(?))";
  const parts = getDb()
    .prepare(
      `SELECT id, category_id AS categoryId, SUM(${of === "spending" ? "-" : ""}charged_amount) AS amount FROM spend_rows
       WHERE workspace_id = ? AND date(date, 'localtime') BETWEEN ? AND ? AND status = 'completed'
         AND kind = '${of === "spending" ? "expense" : "income"}' AND ${countedSql()} ${only}
       GROUP BY id, category_id`
    )
    .all(workspaceId, from, to, ...(Array.isArray(category) ? [JSON.stringify(category)] : [])) as Part[];
  return describe(workspaceId, parts);
}

/** See getCashFlow. */
export function homeNotCountedRows(workspaceId: number, from: string, to: string): BreakdownRows {
  const parts = getDb()
    .prepare(
      `SELECT t.id, -t.charged_amount AS amount, CASE WHEN t.kind = 'transfer' THEN 'transfer' ELSE 'excluded' END AS reason
       FROM transactions t
       WHERE t.workspace_id = ? AND date(t.date, 'localtime') BETWEEN ? AND ?
         AND t.status = 'completed' AND t.charged_amount < 0
         AND (t.kind = 'transfer' OR ${notCountedSql("t")}) AND ${scopeSql("t")}
         AND NOT ${savingSideSql("t")} AND NOT ${onAssetSql("t")}`
    )
    .all(workspaceId, from, to) as Part[];
  return describe(workspaceId, parts);
}

/** See savedBetween. */
export function savedRows(workspaceId: number, from: string, to: string): BreakdownRows {
  const parts = getDb()
    .prepare(
      `SELECT t.id, -t.charged_amount AS amount FROM transactions t
       WHERE t.workspace_id = ? AND t.status = 'completed' AND date(t.date, 'localtime') BETWEEN ? AND ?
         AND ${savingSideSql("t")} AND ${scopeSql("t")}`
    )
    .all(workspaceId, from, to) as Part[];
  return describe(workspaceId, parts);
}

export function depositBreakdown(
  workspaceId: number,
  from: string,
  to: string,
  source: "accounts" | "outside" | null
): BreakdownRows {
  return describe(workspaceId, depositRows(workspaceId, from, to, source).map(({ id, amount }) => ({ id, amount })));
}

export function leftOtherBreakdown(workspaceId: number): BreakdownRows {
  const kindOf = getDb().prepare(
    `SELECT t.status, t.kind, CASE WHEN ${countedSql("t")} THEN 1 ELSE 0 END AS counted FROM transactions t WHERE t.id = ?`
  );
  return describe(
    workspaceId,
    leftOtherRows(workspaceId).map(({ id, amount, moved }) => {
      const row = kindOf.get(id) as { status: string; kind: string; counted: number };
      const reason: BreakdownReason =
        row.status === "pending"
          ? "pending"
          : row.kind === "transfer"
            ? "transfer"
            : row.counted !== 1
              ? "excluded"
              : moved
                ? "spread"
                : "noBalance";
      return { id, amount, reason };
    })
  );
}

/** Spending, savings and card bills read as positive numbers, like on screen. */
export function cycleBreakdown(workspaceId: number, part: CyclePart): BreakdownRows {
  const sign = part === "income" || part === "other" ? 1 : -1;
  return describe(workspaceId, cycleRows(workspaceId, part).map(({ id, amount }) => ({ id, amount: sign * amount })));
}

export function statementBreakdown(workspaceId: number, s: Parameters<typeof statementRows>[1]): BreakdownRows {
  return describe(workspaceId, statementRows(workspaceId, s));
}

/** Everything that moved one account from a day until today. */
export function accountBreakdown(workspaceId: number, credentialId: number, accountNumber: string, from: string): BreakdownRows {
  const parts = getDb()
    .prepare(
      `SELECT t.id, t.charged_amount AS amount FROM transactions t
       WHERE t.workspace_id = ? AND t.credential_id = ? AND t.account_number = ? AND t.status = 'completed'
         AND date(t.date, 'localtime') BETWEEN ? AND ? AND ${scopeSql("t")}`
    )
    .all(workspaceId, credentialId, accountNumber, from, toISODay(new Date())) as Part[];
  return describe(workspaceId, parts);
}

/** What a login's cards will be charged on one day, as the next 30 days list it. */
export function upcomingBillBreakdown(workspaceId: number, credentialId: number, date: string): BreakdownRows {
  const now = new Date();
  return describe(
    workspaceId,
    loadInsightRows(workspaceId, now)
      .filter((r) => r.credentialId === credentialId && r.chargeDay === date && waitsForBill(r, toISODay(now)))
      .map((r) => ({ id: r.id, amount: -r.amount }))
  );
}

/** Payments to a business (or from it), under every name it goes by. */
export function merchantBreakdown(workspaceId: number, merchant: string, direction: "out" | "in"): BreakdownRows {
  const rows = loadInsightRows(workspaceId, new Date());
  const keys = buildMerchantKeys(workspaceId, rows.map((r) => r.description));
  const key = keys.get(merchant) ?? merchant;
  const sign = direction === "out" ? -1 : 1;
  return describe(
    workspaceId,
    rows
      .filter((r) => (keys.get(r.description) ?? r.description) === key && r.amount * sign > 0 && r.status === "completed")
      .map((r) => ({ id: r.id, amount: r.amount * sign }))
  );
}

/** See feesSummary. */
export function feesBreakdown(workspaceId: number, of: "fees" | "foreign", merchant: string | null): BreakdownRows {
  const now = new Date();
  const since = feesSince(toISODay(now));
  const test = of === "fees" ? isFee : isForeign;
  const rows = loadInsightRows(workspaceId, now);
  const keys = merchant === null ? null : buildMerchantKeys(workspaceId, rows.map((r) => r.description));
  const keyOf = (name: string) => keys?.get(name) ?? name;
  return describe(
    workspaceId,
    rows
      .filter((r) => r.day >= since && r.amount < 0 && test(r) && (merchant === null || keyOf(r.description) === keyOf(merchant)))
      .map((r) => ({ id: r.id, amount: -r.amount }))
  );
}

export function listBreakdown(workspaceId: number, params: TransactionListParams, of: "spent" | "income" | "notCounted"): BreakdownRows {
  return describe(workspaceId, listTotalRows(workspaceId, params, of));
}
