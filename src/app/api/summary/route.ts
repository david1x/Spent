import { NextResponse } from "next/server";
import {
  getMonthlySummary,
  getTopMerchants,
  getCategoryBreakdown,
  getPeriodTotal,
  getPeriodCount,
  getCategorySpendInRange,
  getTopMerchantPerCategory,
  getNeedsReviewCountByCategory,
} from "@/server/db/queries/transactions";
import { getAllCategories } from "@/server/db/queries/categories";
import {
  getAllBudgets,
  getAutoBudgetAverage,
  getCarriedOver,
  withCarry,
} from "@/server/db/queries/budgets";
import { getPeriodStartDay, getWorkspaceSetting } from "@/server/db/queries/settings";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import { computeStatus, pacePhrase } from "@/server/lib/pace";
import { daysToIncome } from "@/server/insights/cash";
import {
  dayOfPeriod,
  periodContaining,
  periodLength,
  periodMonthName,
  periodRange,
  shiftPeriod,
  toISODay,
} from "@/lib/period";
import type {
  BudgetSource,
  CategoryChange,
  CategoryChanges,
  CategoryWithData,
} from "@/lib/types";
import { UNCATEGORIZED_ID } from "@/lib/types";
import { withRequestScope } from "@/server/lib/scope";

function parseISODate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

async function handleGET(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { searchParams } = new URL(request.url);
  const today = new Date();
  // Calendar month, or payday to payday. The page sends the range it shows;
  // the default is the period containing today.
  const startDay = getPeriodStartDay(workspaceId);
  const fallback = periodRange(periodContaining(today, startDay));
  const from = searchParams.get("from") ?? fallback.from;
  const to = searchParams.get("to") ?? fallback.to;
  const months = Number(searchParams.get("months") ?? "12");

  const period = periodContaining(parseISODate(from), startDay);
  const monthLabel = periodMonthName(period, "en");
  const totalDays = periodLength(period);
  const elapsedDays = Math.max(1, dayOfPeriod(period, today));
  const timeElapsedPercent = Math.min(100, (elapsedDays / totalDays) * 100);

  const daysUntilPayday = daysToIncome(workspaceId, today);
  // Today counts: it can still be spent in. Null for a period that isn't running.
  const isRunning = today >= period.start && toISODay(today) <= toISODay(period.end);
  const daysLeft = isRunning ? totalDays - elapsedDays + 1 : 0;

  const { from: prevFrom, to: prevTo } = periodRange(shiftPeriod(period, -1, startDay));

  const categories = getAllCategories(workspaceId, "expense");
  const currentSpend = getCategorySpendInRange(workspaceId, from, to);
  const prevSpend = getCategorySpendInRange(workspaceId, prevFrom, prevTo);
  const topMerchants = getTopMerchantPerCategory(workspaceId, from, to);
  const explicitBudgets = getAllBudgets(workspaceId);
  const carriedOver = getCarriedOver(workspaceId, from);
  const needsReviewCounts = getNeedsReviewCountByCategory(workspaceId, from, to);
  const needsReviewMap = new Map(
    needsReviewCounts.map((r) => [r.categoryId, r.count])
  );

  const currentMap = new Map(currentSpend.map((s) => [s.categoryId, s]));
  const prevMap = new Map(prevSpend.map((s) => [s.categoryId, s.amount]));
  const topMerchantMap = new Map(
    topMerchants.map((m) => [m.categoryId, m])
  );
  const budgetMap = new Map(
    explicitBudgets.map((b) => [b.categoryId, b])
  );

  // Identify parents (any category that is referenced as parent_id by at
  // least one other category). Parents get synthetic rollup rows.
  const parentIdSet = new Set<number>();
  const childrenByParent = new Map<number, typeof categories>();
  for (const c of categories) {
    if (c.parentId != null) {
      parentIdSet.add(c.parentId);
      const list = childrenByParent.get(c.parentId) ?? [];
      list.push(c);
      childrenByParent.set(c.parentId, list);
    }
  }
  const parentNameById = new Map<number, string>();
  for (const c of categories) {
    if (parentIdSet.has(c.id)) parentNameById.set(c.id, c.name);
  }

  function leafRow(cat: (typeof categories)[number]): CategoryWithData {
    const spend = currentMap.get(cat.id);
    const spent = spend?.amount ?? 0;
    const count = spend?.count ?? 0;
    const prev = prevMap.get(cat.id) ?? null;
    const vsLastMonth =
      prev != null && prev > 0 ? ((spent - prev) / prev) * 100 : null;
    const topMerchant = topMerchantMap.get(cat.id)?.merchant ?? null;
    const needsReviewCount = needsReviewMap.get(cat.id) ?? 0;

    if (cat.budgetMode === "tracking") {
      return {
        categoryId: cat.id,
        parentId: cat.parentId,
        parentName: cat.parentId != null
          ? parentNameById.get(cat.parentId) ?? null
          : null,
        isParent: false,
        budgetSource: "leaf" satisfies BudgetSource,
        categoryName: cat.name,
        categoryColor: cat.color,
        categoryIcon: cat.icon,
        budgetMode: cat.budgetMode,
        spent,
        transactionCount: count,
        topMerchant,
        budget: 0,
        baseBudget: 0,
        carriedOver: null,
        isAutoBudget: false,
        vsLastMonth,
        remaining: 0,
        perDayRemaining: null,
        percentSpent: 0,
        status: "on-track",
        needsReviewCount,
        vsTypical: null,
      };
    }

    const explicit = budgetMap.get(cat.id);
    const baseBudget = explicit?.monthlyAmount ?? 0;
    const budget = withCarry(baseBudget, carriedOver.get(cat.id));
    const remaining = Math.max(0, budget - spent);
    const perDayRemaining =
      daysLeft > 0 && remaining > 0
        ? remaining / daysLeft
        : null;
    const percentSpent = budget > 0 ? (spent / budget) * 100 : 0;
    const status = computeStatus(spent, budget, timeElapsedPercent);
    return {
      categoryId: cat.id,
      parentId: cat.parentId,
      parentName: cat.parentId != null
        ? parentNameById.get(cat.parentId) ?? null
        : null,
      isParent: false,
      budgetSource: "leaf" satisfies BudgetSource,
      categoryName: cat.name,
      categoryColor: cat.color,
      categoryIcon: cat.icon,
      budgetMode: cat.budgetMode,
      spent,
      transactionCount: count,
      topMerchant,
      budget,
      baseBudget,
      carriedOver: baseBudget > 0 ? (carriedOver.get(cat.id) ?? null) : null,
      isAutoBudget: false,
      vsLastMonth,
      remaining,
      perDayRemaining,
      percentSpent,
      status,
      needsReviewCount,
      vsTypical: null,
    };
  }

  // Build leaf rows for all non-parent categories. Parent rows do NOT
  // appear as leaves - they only appear as synthetic rollup rows.
  const leafRows: CategoryWithData[] = categories
    .filter((c) => !parentIdSet.has(c.id))
    .map(leafRow);
  const leafById = new Map(leafRows.map((r) => [r.categoryId, r]));

  // Build a parent rollup row per parent category. Aggregates over its
  // direct children's leaf rows.
  const parentRows: CategoryWithData[] = [];
  for (const parent of categories) {
    if (!parentIdSet.has(parent.id)) continue;
    const kids = childrenByParent.get(parent.id) ?? [];
    const kidRows = kids
      .map((k) => leafById.get(k.id))
      .filter((r): r is CategoryWithData => !!r);

    const spent = kidRows.reduce((s, r) => s + r.spent, 0);
    const transactionCount = kidRows.reduce(
      (s, r) => s + r.transactionCount,
      0
    );
    const needsReviewCount = kidRows.reduce(
      (s, r) => s + r.needsReviewCount,
      0
    );
    const prevTotal = kids.reduce(
      (s, k) => s + (prevMap.get(k.id) ?? 0),
      0
    );
    const vsLastMonth =
      prevTotal > 0 ? ((spent - prevTotal) / prevTotal) * 100 : null;

    // topMerchant: whichever child's top merchant has the largest spend
    let topMerchant: string | null = null;
    let topMerchantAmount = -Infinity;
    for (const k of kids) {
      const m = topMerchantMap.get(k.id);
      if (m && m.amount > topMerchantAmount) {
        topMerchantAmount = m.amount;
        topMerchant = m.merchant;
      }
    }

    // Budget: parent has its own explicit budget when in "budgeted" mode AND
    // a budget row exists for it. Otherwise roll up sum of budgeted children.
    const ownExplicit = budgetMap.get(parent.id);
    const usesOwn =
      parent.budgetMode === "budgeted" && ownExplicit !== undefined;
    let budget = 0;
    let baseBudget = 0;
    let carried: number | null = null;
    let budgetSource: BudgetSource = "rollup";
    if (usesOwn && ownExplicit) {
      baseBudget = ownExplicit.monthlyAmount;
      carried = carriedOver.get(parent.id) ?? null;
      budget = withCarry(baseBudget, carried ?? undefined);
      budgetSource = "own";
    } else {
      const budgeted = kidRows.filter((r) => r.budgetMode === "budgeted");
      budget = budgeted.reduce((s, r) => s + r.budget, 0);
      baseBudget = budgeted.reduce((s, r) => s + r.baseBudget, 0);
      const carrying = budgeted.filter((r) => r.carriedOver !== null);
      carried = carrying.length > 0 ? carrying.reduce((s, r) => s + (r.carriedOver ?? 0), 0) : null;
      budgetSource = "rollup";
    }

    const remaining = Math.max(0, budget - spent);
    const perDayRemaining =
      daysLeft > 0 && remaining > 0 ? remaining / daysLeft : null;
    const percentSpent = budget > 0 ? (spent / budget) * 100 : 0;
    const status = computeStatus(spent, budget, timeElapsedPercent);

    parentRows.push({
      categoryId: parent.id,
      parentId: null,
      parentName: null,
      isParent: true,
      budgetSource,
      childCount: kids.length,
      categoryName: parent.name,
      categoryColor: parent.color,
      categoryIcon: parent.icon,
      budgetMode: parent.budgetMode,
      spent,
      transactionCount,
      topMerchant,
      budget,
      baseBudget,
      carriedOver: carried,
      isAutoBudget: false,
      vsLastMonth,
      remaining,
      perDayRemaining,
      percentSpent,
      status,
      needsReviewCount,
      vsTypical: null,
    });
  }

  const categoriesWithData: CategoryWithData[] = [...parentRows, ...leafRows];

  // Category change vs last period. While the viewed period is still running,
  // compare against the same number of days at the start of last period so a
  // half-finished month never reads as a big drop.
  const viewedDays = dayOfPeriod(period, today);
  const inProgress = viewedDays > 0 && viewedDays < totalDays;
  const prevPeriod = shiftPeriod(period, -1, startDay);
  const compareEnd = inProgress
    ? new Date(
        prevPeriod.start.getFullYear(),
        prevPeriod.start.getMonth(),
        prevPeriod.start.getDate() + viewedDays - 1
      )
    : prevPeriod.end;
  const compareTo = toISODay(compareEnd > prevPeriod.end ? prevPeriod.end : compareEnd);
  const comparedSpend = inProgress
    ? getCategorySpendInRange(workspaceId, prevFrom, compareTo)
    : prevSpend;
  const topLevelOf = new Map<number, (typeof categories)[number]>();
  const byId = new Map(categories.map((c) => [c.id, c]));
  for (const c of categories) {
    const parent = c.parentId != null ? byId.get(c.parentId) : undefined;
    topLevelOf.set(c.id, parent && parentIdSet.has(parent.id) ? parent : c);
  }
  const changeRows = new Map<number, CategoryChange>();
  const addChange = (categoryId: number, field: "current" | "previous", amount: number) => {
    const top = topLevelOf.get(categoryId);
    if (!top) return;
    const row = changeRows.get(top.id) ?? {
      categoryId: top.id,
      ids: [],
      name: top.name,
      color: top.color,
      current: 0,
      previous: 0,
    };
    row[field] += amount;
    if (!row.ids.includes(categoryId)) row.ids.push(categoryId);
    changeRows.set(top.id, row);
  };
  for (const s of currentSpend) addChange(s.categoryId, "current", s.amount);
  for (const s of comparedSpend) addChange(s.categoryId, "previous", s.amount);
  // Spending with no category yet, so the change adds up to the period totals.
  const sumOf = (rows: { amount: number }[]) => rows.reduce((s, r) => s + r.amount, 0);
  const periodTotal = getPeriodTotal(workspaceId, from, to);
  const uncategorizedNow = periodTotal - sumOf(currentSpend);
  const uncategorizedThen = getPeriodTotal(workspaceId, prevFrom, compareTo) - sumOf(comparedSpend);
  if (uncategorizedNow >= 1 || uncategorizedThen >= 1) {
    changeRows.set(UNCATEGORIZED_ID, {
      categoryId: UNCATEGORIZED_ID,
      ids: [],
      name: "",
      color: "#8A94A3",
      current: Math.max(0, uncategorizedNow),
      previous: Math.max(0, uncategorizedThen),
    });
  }
  const changes: CategoryChanges = {
    sameDays: inProgress,
    previousFrom: prevFrom,
    previousTo: compareTo,
    rows: [...changeRows.values()].filter((r) => r.current > 0 || r.previous > 0),
  };

  const transactionCount = getPeriodCount(workspaceId, from, to);

  // Hero total comes from the workspace-level monthly target. ALL spend
  // counts against it — tracking-mode is a per-category organizational tag
  // only and does not exclude spend from the hero verdict. Per-category
  // budgets continue to drive their own category cards independently.
  const monthlyTargetRaw = getWorkspaceSetting(workspaceId, "monthly_target");
  const monthlyTargetParsed = monthlyTargetRaw != null ? Number(monthlyTargetRaw) : NaN;
  const monthlyTarget =
    Number.isFinite(monthlyTargetParsed) && monthlyTargetParsed > 0
      ? monthlyTargetParsed
      : 0;
  const totalBudget = monthlyTarget;
  const budgetedSpent = periodTotal;

  // Typical monthly spend for the facts-mode CTA: sum of 3-month
  // per-category rolling average, rounded to the nearest 100. Null when
  // there's no completed history yet.
  const autoSource = getAutoBudgetAverage(workspaceId, 3);
  const typicalSum = autoSource.reduce((s, r) => s + (r.amount ?? 0), 0);
  const typicalMonthly =
    typicalSum > 0 ? Math.round(typicalSum / 100) * 100 : null;

  const overallPercentSpent =
    totalBudget > 0 ? (periodTotal / totalBudget) * 100 : 0;
  const phrase = pacePhrase(
    periodTotal,
    budgetedSpent,
    totalBudget,
    timeElapsedPercent,
    monthLabel
  );

  // Format the date for hero header (e.g., "Tuesday, May 19")
  const todayLabel = today.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  return NextResponse.json({
    periodTotal,
    transactionCount,
    monthlySpend: getMonthlySummary(workspaceId, months),
    topMerchants: getTopMerchants(workspaceId, from, to),
    categoryBreakdown: getCategoryBreakdown(workspaceId, from, to),
    // New fields for the budgets dashboard:
    categoriesWithData,
    changes,
    totalBudget,
    budgetedSpent,
    overallPercentSpent,
    timeElapsedPercent,
    daysUntilPayday,
    todayLabel,
    monthLabel,
    pacePhrase: phrase,
    typicalMonthly,
  });
}

/** Every total in this route follows the budget scope (bank bundles) the client picked. */
export async function GET(...args: Parameters<typeof handleGET>) {
  const [request] = args;
  return withRequestScope(request, getWorkspaceIdFromRequest(request), () => handleGET(...args));
}
