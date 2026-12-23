import { NextResponse } from "next/server";
import { getDailyTotals } from "@/server/db/queries/transactions";
import { getAllCategories } from "@/server/db/queries/categories";
import { getAllBudgets } from "@/server/db/queries/budgets";
import { getPeriodStartDay, getWorkspaceSetting } from "@/server/db/queries/settings";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import { withRequestScope } from "@/server/lib/scope";
import { type Period, parseISODay, periodContaining, periodRange, shiftPeriod, toISODay } from "@/lib/period";
import type { SpendingTrend, TrendCategory, TrendPeriod, TrendUnit } from "@/lib/types";

/** Longer spans stop being readable as bars: three years of months, a year of weeks, two months of days. */
const MAX_PERIODS: Record<TrendUnit, number> = { month: 36, week: 54, day: 62 };

function parseUnit(raw: string | null): TrendUnit {
  return raw === "week" || raw === "day" ? raw : "month";
}

/**
 * Days or Sunday-to-Saturday weeks inside a span, up to today. The first and
 * last week are cut at the span's edges, so they add up to exactly its total.
 */
function shortPeriods(from: Date, to: Date, today: Date, unit: "week" | "day"): Period[] {
  const end = to < today ? to : new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const out: Period[] = [];
  let start = from;
  while (start <= end && out.length < MAX_PERIODS[unit]) {
    const toSaturday = unit === "week" ? 6 - start.getDay() : 0;
    const last = new Date(start.getFullYear(), start.getMonth(), start.getDate() + toSaturday);
    out.push({ start, end: last < to ? last : to });
    start = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
  }
  return out;
}

/**
 * Spending per budget period across a span (the Budgets page's multi-month
 * view). `from` and `to` are any days inside the first and last period; each
 * period is a calendar month or payday to payday, like the month view.
 * With `unit=week` or `unit=day` the same span is cut into weeks or days.
 */
async function handleGET(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { searchParams } = new URL(request.url);
  const startDay = getPeriodStartDay(workspaceId);
  const today = new Date();
  const current = periodContaining(today, startDay);

  const toDay = parseISODay(searchParams.get("to") ?? "") ?? today;
  const fromDay =
    parseISODay(searchParams.get("from") ?? "") ?? shiftPeriod(current, -11, startDay).start;
  // Nothing to show after the running period.
  let last = periodContaining(toDay, startDay);
  if (last.start > current.start) last = current;
  let first = periodContaining(fromDay, startDay);
  if (first.start > last.start) first = last;

  const unit = parseUnit(searchParams.get("unit"));
  const spans: Period[] = [];
  if (unit === "month") {
    for (let p = first; p.start <= last.start && spans.length < MAX_PERIODS.month; p = shiftPeriod(p, 1, startDay)) {
      spans.push(p);
    }
  } else {
    // A span that hasn't started has no weeks yet.
    spans.push(...shortPeriods(fromDay, toDay, today, unit));
  }
  const now = toISODay(today);
  const periods = spans.map((p) => {
    const range = periodRange(p);
    return { ...range, inProgress: range.from <= now && range.to >= now };
  });

  const categories = getAllCategories(workspaceId, "expense");
  const byId = new Map(categories.map((c) => [c.id, c]));
  const parentIds = new Set(categories.filter((c) => c.parentId != null).map((c) => c.parentId!));
  // A child's spending counts toward its parent, as on the month view's charts.
  const topLevelId = (id: number) => {
    const parentId = byId.get(id)?.parentId;
    return parentId != null && parentIds.has(parentId) ? parentId : id;
  };

  const totals = new Map<number, number>();
  const result: TrendPeriod[] = periods.map((p) => ({
    ...p,
    spent: 0,
    income: 0,
    byCategory: {},
    uncategorized: 0,
    oneTime: 0,
    oneTimeByCategory: {},
  }));
  const days =
    result.length > 0 ? getDailyTotals(workspaceId, result[0].from, result[result.length - 1].to) : [];
  // Days come in order, and so do the periods.
  let at = 0;
  for (const d of days) {
    while (at < result.length - 1 && d.day > result[at].to) at++;
    const p = result[at];
    p.spent += d.spent;
    p.income += d.income;
    p.oneTime += d.oneTime;
    if (d.spent === 0) continue;
    if (d.categoryId === null) {
      p.uncategorized += d.spent;
      continue;
    }
    const id = topLevelId(d.categoryId);
    p.byCategory[id] = (p.byCategory[id] ?? 0) + d.spent;
    totals.set(id, (totals.get(id) ?? 0) + d.spent);
    if (d.oneTime > 0) p.oneTimeByCategory[id] = (p.oneTimeByCategory[id] ?? 0) + d.oneTime;
  }

  // Same budget rules as the month view: a parent uses its own budget when it
  // has one, else the sum of its budgeted children. Tracking-only is 0.
  const budgets = new Map(getAllBudgets(workspaceId).map((b) => [b.categoryId, b.monthlyAmount]));
  const budgetOf = (id: number): number => {
    const cat = byId.get(id);
    if (!cat) return 0;
    if (parentIds.has(id)) {
      const own = budgets.get(id);
      if (cat.budgetMode === "budgeted" && own !== undefined) return own;
      return categories
        .filter((c) => c.parentId === id && c.budgetMode === "budgeted")
        .reduce((s, c) => s + (budgets.get(c.id) ?? 0), 0);
    }
    return cat.budgetMode === "budgeted" ? (budgets.get(id) ?? 0) : 0;
  };

  const trendCategories: TrendCategory[] = [...totals.entries()]
    .filter(([, total]) => total > 0)
    .map(([id, total]) => {
      const cat = byId.get(id);
      return {
        categoryId: id,
        name: cat?.name ?? "",
        color: cat?.color ?? "#888888",
        total,
        monthlyBudget: budgetOf(id),
      };
    })
    .sort((a, b) => b.total - a.total);

  const targetRaw = Number(getWorkspaceSetting(workspaceId, "monthly_target") ?? NaN);

  const body: SpendingTrend = {
    periods: result,
    categories: trendCategories,
    monthlyTarget: Number.isFinite(targetRaw) && targetRaw > 0 ? targetRaw : 0,
  };
  return NextResponse.json(body);
}

/** Totals follow the budget scope (bank bundles) the client picked, like /api/summary. */
export async function GET(...args: Parameters<typeof handleGET>) {
  const [request] = args;
  return withRequestScope(request, getWorkspaceIdFromRequest(request), () => handleGET(...args));
}
