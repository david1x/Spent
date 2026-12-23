import "server-only";

import { getDb } from "../index";
import { toLocalISODate } from "../../lib/date-utils";
import { periodContaining, periodRange, parseISODay, shiftPeriod } from "@/lib/period";
import { countedSql } from "./counted";
import { getPeriodStartDay } from "./settings";
import { getCategorySpendInRange } from "./transactions";

export interface BudgetRow {
  categoryId: number;
  monthlyAmount: number;
  isAuto: boolean;
  /** What's left at the end of a period moves to the next one. */
  rollover: boolean;
}

const currentPeriodStart = (workspaceId: number) =>
  periodRange(periodContaining(new Date(), getPeriodStartDay(workspaceId))).from;

export function getAllBudgets(workspaceId: number): BudgetRow[] {
  const rows = getDb()
    .prepare(
      `SELECT category_id as categoryId, monthly_amount as monthlyAmount, is_auto as isAuto,
              rollover_from as rolloverFrom
       FROM budgets WHERE workspace_id = ?`
    )
    .all(workspaceId) as {
    categoryId: number;
    monthlyAmount: number;
    isAuto: number;
    rolloverFrom: string | null;
  }[];
  return rows.map((r) => ({
    categoryId: r.categoryId,
    monthlyAmount: r.monthlyAmount,
    isAuto: r.isAuto === 1,
    rollover: r.rolloverFrom != null,
  }));
}

export function getBudgetForCategory(
  workspaceId: number,
  categoryId: number
): BudgetRow | null {
  const row = getDb()
    .prepare(
      `SELECT category_id as categoryId, monthly_amount as monthlyAmount, is_auto as isAuto,
              rollover_from as rolloverFrom
       FROM budgets WHERE workspace_id = ? AND category_id = ?`
    )
    .get(workspaceId, categoryId) as
    | { categoryId: number; monthlyAmount: number; isAuto: number; rolloverFrom: string | null }
    | undefined;
  if (!row) return null;
  return {
    categoryId: row.categoryId,
    monthlyAmount: row.monthlyAmount,
    isAuto: row.isAuto === 1,
    rollover: row.rolloverFrom != null,
  };
}

export function setBudget(
  workspaceId: number,
  categoryId: number,
  amount: number,
  isAuto = false
): void {
  // Remember the amount from this period on, so carrying over reads each
  // earlier period with the budget it had then.
  getDb()
    .prepare(
      `INSERT INTO budget_history (workspace_id, category_id, effective_from, monthly_amount) VALUES (?, ?, ?, ?)
       ON CONFLICT(workspace_id, category_id, effective_from) DO UPDATE SET monthly_amount = excluded.monthly_amount`
    )
    .run(workspaceId, categoryId, currentPeriodStart(workspaceId), amount);
  getDb()
    .prepare(
      `INSERT INTO budgets (workspace_id, category_id, monthly_amount, is_auto, updated_at)
       VALUES (?, ?, ?, ?, datetime('now'))
       ON CONFLICT(workspace_id, category_id) DO UPDATE SET
         monthly_amount = excluded.monthly_amount,
         is_auto = excluded.is_auto,
         updated_at = excluded.updated_at`
    )
    .run(workspaceId, categoryId, amount, isAuto ? 1 : 0);
}

export function deleteBudget(workspaceId: number, categoryId: number): void {
  getDb()
    .prepare("DELETE FROM budgets WHERE workspace_id = ? AND category_id = ?")
    .run(workspaceId, categoryId);
  getDb()
    .prepare("DELETE FROM budget_history WHERE workspace_id = ? AND category_id = ?")
    .run(workspaceId, categoryId);
}

/** Turns category carry over on (from the current period, with nothing carried yet) or off. */
export function setBudgetRollover(workspaceId: number, categoryId: number, on: boolean): void {
  getDb()
    .prepare(
      on
        ? "UPDATE budgets SET rollover_from = COALESCE(rollover_from, ?) WHERE workspace_id = ? AND category_id = ?"
        : "UPDATE budgets SET rollover_from = NULL WHERE workspace_id = ? AND category_id = ?"
    )
    .run(...(on ? [currentPeriodStart(workspaceId)] : []), workspaceId, categoryId);
}

/** Far enough back for any budget; keeps a corrupt date from looping. */
const MAX_ROLLOVER_PERIODS = 120;

/**
 * What each carry-over category brings into the period starting at `from`:
 * every period since it was turned on, budget less spending. Below zero when
 * it was overspent. A parent category's budget covers its subcategories.
 */
export function getCarriedOver(workspaceId: number, from: string): Map<number, number> {
  const db = getDb();
  const budgets = db
    .prepare(
      `SELECT category_id AS categoryId, monthly_amount AS amount, rollover_from AS since
       FROM budgets WHERE workspace_id = ? AND rollover_from IS NOT NULL`
    )
    .all(workspaceId) as { categoryId: number; amount: number; since: string }[];
  const carried = new Map<number, number>();
  if (budgets.length === 0) return carried;

  const startDay = getPeriodStartDay(workspaceId);
  const history = db
    .prepare(
      `SELECT category_id AS categoryId, effective_from AS since, monthly_amount AS amount
       FROM budget_history WHERE workspace_id = ? ORDER BY effective_from DESC`
    )
    .all(workspaceId) as { categoryId: number; since: string; amount: number }[];
  const parentOf = new Map(
    (
      db.prepare("SELECT id, parent_id AS parentId FROM categories WHERE workspace_id = ?").all(workspaceId) as {
        id: number;
        parentId: number | null;
      }[]
    ).map((c) => [c.id, c.parentId])
  );

  const first = parseISODay(budgets.reduce((m, b) => (b.since < m ? b.since : m), budgets[0].since));
  if (!first) return carried;
  let period = periodContaining(first, startDay);
  for (let i = 0; i < MAX_ROLLOVER_PERIODS; i++, period = shiftPeriod(period, 1, startDay)) {
    const range = periodRange(period);
    if (range.from >= from) break;
    const spent = new Map<number, number>();
    for (const s of getCategorySpendInRange(workspaceId, range.from, range.to)) {
      spent.set(s.categoryId, (spent.get(s.categoryId) ?? 0) + s.amount);
      const parent = parentOf.get(s.categoryId);
      if (parent != null) spent.set(parent, (spent.get(parent) ?? 0) + s.amount);
    }
    for (const b of budgets) {
      if (range.to < b.since) continue;
      const had = history.find((h) => h.categoryId === b.categoryId && h.since <= range.to)?.amount ?? b.amount;
      carried.set(b.categoryId, (carried.get(b.categoryId) ?? 0) + had - (spent.get(b.categoryId) ?? 0));
    }
  }
  // On, with no earlier period to carry from yet.
  for (const b of budgets) carried.set(b.categoryId, Math.round((carried.get(b.categoryId) ?? 0) * 100) / 100);
  return carried;
}

/**
 * The amount to spend this period once `carried` is added. A budget eaten up
 * by earlier overspending stays a budget (of next to nothing), since zero
 * means "no budget" everywhere else.
 */
export function withCarry(amount: number, carried: number | undefined): number {
  if (carried === undefined || amount <= 0) return amount;
  return Math.max(0.01, amount + carried);
}

interface AutoSpend {
  categoryId: number;
  amount: number;
}

/**
 * Auto-budget default: average monthly spend across the last N completed
 * calendar months (excluding the current month). Divides by months *available*,
 * so a fresh DB with one month of history returns that month's spend, not
 * one-third of it.
 */
export function getAutoBudgetAverage(
  workspaceId: number,
  monthsBack: number = 3
): AutoSpend[] {
  const now = new Date();
  const periods: { from: string; to: string }[] = [];
  for (let i = 1; i <= monthsBack; i++) {
    const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 0);
    periods.push({
      from: toLocalISODate(start),
      to: toLocalISODate(end),
    });
  }

  const db = getDb();
  const totals = new Map<number, number>();
  const monthsSeen = new Map<number, number>();

  for (const { from, to } of periods) {
    const rows = db
      .prepare(
        `SELECT category_id as categoryId, SUM(ABS(charged_amount)) as amount
         FROM spend_rows
         WHERE workspace_id = ? AND date(date, 'localtime') >= ? AND date(date, 'localtime') <= ? AND status = 'completed' AND category_id IS NOT NULL
           AND kind = 'expense' AND one_time = 0 AND ${countedSql()}
         GROUP BY category_id`
      )
      .all(workspaceId, from, to) as AutoSpend[];

    for (const r of rows) {
      if (r.amount <= 0) continue;
      totals.set(r.categoryId, (totals.get(r.categoryId) ?? 0) + r.amount);
      monthsSeen.set(r.categoryId, (monthsSeen.get(r.categoryId) ?? 0) + 1);
    }
  }

  const result: AutoSpend[] = [];
  for (const [categoryId, total] of totals) {
    const months = monthsSeen.get(categoryId) ?? 1;
    result.push({ categoryId, amount: total / months });
  }
  return result;
}
