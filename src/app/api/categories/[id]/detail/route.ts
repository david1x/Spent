import { NextResponse } from "next/server";
import {
  queryTransactions,
  getCategorySpendByDay,
  getTopMerchantsForCategory,
  getSpreadTransactionsCovering,
} from "@/server/db/queries/transactions";
import { getAllCategories } from "@/server/db/queries/categories";
import { getAllBudgets, getAutoBudgetAverage, getCarriedOver, withCarry } from "@/server/db/queries/budgets";
import { getPeriodStartDay } from "@/server/db/queries/settings";
import { periodContaining, periodRange, shiftPeriod } from "@/lib/period";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import type { BudgetSource } from "@/lib/types";
import { withRequestScope } from "@/server/lib/scope";

async function handleGET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const categoryId = Number(id);
  if (!Number.isFinite(categoryId)) {
    return NextResponse.json({ error: "invalid id" }, { status: 400 });
  }

  const { searchParams } = new URL(request.url);
  // Calendar month, or payday to payday; "previous" follows the same rule.
  const startDay = getPeriodStartDay(workspaceId);
  const fallback = periodRange(periodContaining(new Date(), startDay));
  const from = searchParams.get("from") ?? fallback.from;
  const to = searchParams.get("to") ?? fallback.to;

  const [fy, fm, fd] = from.split("-").map(Number);
  const period = periodContaining(new Date(fy, (fm ?? 1) - 1, fd ?? 1), startDay);
  const { from: prevFrom, to: prevTo } = periodRange(shiftPeriod(period, -1, startDay));

  const allCategories = getAllCategories(workspaceId);
  const category = allCategories.find((c) => c.id === categoryId);
  if (!category) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  // Identify children if this category is a parent.
  const children = allCategories.filter((c) => c.parentId === categoryId);
  const isParent = children.length > 0;

  // For parents, aggregate across all child ids. For leaves, behave as before.
  const targetIds = isParent ? children.map((c) => c.id) : [categoryId];

  // Daily spend: sum per-day across the target ids.
  const perTargetDaily = targetIds.map((tid) =>
    getCategorySpendByDay(workspaceId, tid, from, to)
  );
  const dailyMap = new Map<string, number>();
  for (const series of perTargetDaily) {
    for (const d of series) {
      dailyMap.set(d.date, (dailyMap.get(d.date) ?? 0) + d.amount);
    }
  }
  const dailySpend = Array.from(dailyMap.entries())
    .map(([date, amount]) => ({ date, amount }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const spent = dailySpend.reduce((sum, d) => sum + d.amount, 0);

  const allBudgets = getAllBudgets(workspaceId);
  const allAuto = getAutoBudgetAverage(workspaceId, 3);
  const carriedOver = getCarriedOver(workspaceId, from);
  // Budgets as the Budget page counts them: with what carried over, and no
  // amount for a category nobody set one on (its average is `vsTypical`).
  const effective = (id: number) => {
    const own = allBudgets.find((b) => b.categoryId === id);
    return own ? withCarry(own.monthlyAmount, carriedOver.get(id)) : 0;
  };

  const isTracking = category.budgetMode === "tracking";
  let budget = 0;
  let baseBudget = 0;
  let carried: number | null = null;
  let isAutoBudget = false;
  let budgetSource: BudgetSource = "leaf";

  if (isParent) {
    const ownExplicit = allBudgets.find((b) => b.categoryId === categoryId);
    const usesOwn = !isTracking && ownExplicit !== undefined;
    if (usesOwn && ownExplicit) {
      budget = effective(categoryId);
      baseBudget = ownExplicit.monthlyAmount;
      carried = carriedOver.get(categoryId) ?? null;
      budgetSource = "own";
    } else {
      const budgeted = children.filter((c) => c.budgetMode !== "tracking");
      budget = budgeted.reduce((sum, c) => sum + effective(c.id), 0);
      baseBudget = budgeted.reduce(
        (sum, c) => sum + (allBudgets.find((b) => b.categoryId === c.id)?.monthlyAmount ?? 0),
        0
      );
      const carrying = budgeted.filter((c) => carriedOver.has(c.id));
      carried = carrying.length > 0 ? carrying.reduce((s, c) => s + (carriedOver.get(c.id) ?? 0), 0) : null;
      budgetSource = "rollup";
    }
  } else {
    const explicitBudget = allBudgets.find(
      (b) => b.categoryId === categoryId
    );
    if (!isTracking && explicitBudget) {
      budget = effective(categoryId);
      baseBudget = explicitBudget.monthlyAmount;
      carried = carriedOver.get(categoryId) ?? null;
      isAutoBudget = explicitBudget.isAuto;
    }
    budgetSource = "leaf";
  }

  // vsTypical: parent rolls up children's typicals when not in own-budget mode.
  let vsTypical: { typical: number; percentDiff: number } | null = null;
  if (isParent) {
    if (budgetSource !== "own") {
      const typical = children.reduce(
        (s, c) =>
          s + (allAuto.find((a) => a.categoryId === c.id)?.amount ?? 0),
        0
      );
      if (typical > 0) {
        vsTypical = {
          typical,
          percentDiff: ((spent - typical) / typical) * 100,
        };
      }
    }
  } else {
    const autoAmount =
      allAuto.find((s) => s.categoryId === categoryId)?.amount ?? 0;
    vsTypical =
      isTracking && autoAmount > 0
        ? {
            typical: autoAmount,
            percentDiff: ((spent - autoAmount) / autoAmount) * 100,
          }
        : null;
  }

  const prevPerTarget = targetIds.map((tid) =>
    getCategorySpendByDay(workspaceId, tid, prevFrom, prevTo)
  );
  let prevSpent = 0;
  for (const series of prevPerTarget) {
    for (const d of series) prevSpent += d.amount;
  }
  const vsLastMonth =
    prevSpent > 0 ? ((spent - prevSpent) / prevSpent) * 100 : null;

  const filterKind = category.kind === "income" ? "income" : "expense";

  const { transactions: ownTransactions, total: transactionCount } = queryTransactions(
    workspaceId,
    {
      from,
      to,
      ...(isParent ? { categoryIds: targetIds } : { category: categoryId }),
      kind: filterKind,
      sort: "date",
      order: "desc",
      limit: 50,
    }
  );

  // A payment spread over months shows in every month it's counted in, after
  // that month's own transactions (newest first among them).
  const transactions = [
    ...ownTransactions,
    ...getSpreadTransactionsCovering(workspaceId, targetIds, from, to),
  ];

  const needsReviewTransactions = transactions.filter((t) => t.needsReview);

  // Top merchants: for parents, union across children and re-rank.
  const topMerchants = isParent
    ? aggregateTopMerchants(
        children.map((c) =>
          getTopMerchantsForCategory(workspaceId, c.id, from, to, 12)
        )
      )
    : getTopMerchantsForCategory(workspaceId, categoryId, from, to, 6);

  const avgPerTransaction = transactionCount > 0 ? spent / transactionCount : 0;

  // For parent: build a children breakdown with each child's spend/budget.
  const childrenBreakdown = isParent
    ? children
        .map((c) => {
          const childSpent = (() => {
            const series = perTargetDaily[targetIds.indexOf(c.id)];
            return series.reduce((s, d) => s + d.amount, 0);
          })();
          const childBudget = c.budgetMode === "tracking" ? 0 : effective(c.id);
          return {
            id: c.id,
            name: c.name,
            color: c.color,
            icon: c.icon,
            spent: childSpent,
            budget: childBudget,
            budgetMode: c.budgetMode,
            isAutoBudget: false,
            percentSpent:
              childBudget > 0 ? (childSpent / childBudget) * 100 : 0,
          };
        })
        .sort((a, b) => b.spent - a.spent)
    : null;

  return NextResponse.json({
    category: {
      id: category.id,
      parentId: category.parentId,
      name: category.name,
      color: category.color,
      icon: category.icon,
      kind: category.kind,
      budgetMode: category.budgetMode,
      isParent,
    },
    spent,
    budget,
    baseBudget,
    carriedOver: carried,
    isAutoBudget,
    budgetSource,
    vsTypical,
    remaining: Math.max(0, budget - spent),
    percentSpent: budget > 0 ? (spent / budget) * 100 : 0,
    transactionCount,
    avgPerTransaction,
    vsLastMonth,
    prevSpent,
    prevPeriodLabel: shiftPeriod(period, -1, startDay).start.toLocaleDateString("en-US", {
      month: "long",
    }),
    dailySpend,
    topMerchants,
    transactions,
    needsReviewTransactions,
    needsReviewCount: needsReviewTransactions.length,
    period: { from, to },
    children: childrenBreakdown,
  });
}

function aggregateTopMerchants(
  perCategory: Array<{ merchant: string; amount: number; count: number }[]>
): { merchant: string; amount: number; count: number }[] {
  const merged = new Map<string, { amount: number; count: number }>();
  for (const list of perCategory) {
    for (const m of list) {
      const cur = merged.get(m.merchant) ?? { amount: 0, count: 0 };
      cur.amount += m.amount;
      cur.count += m.count;
      merged.set(m.merchant, cur);
    }
  }
  return Array.from(merged.entries())
    .map(([merchant, v]) => ({ merchant, amount: v.amount, count: v.count }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 6);
}

/** Every total in this route follows the budget scope (bank bundles) the client picked. */
export async function GET(...args: Parameters<typeof handleGET>) {
  const [request] = args;
  return withRequestScope(request, getWorkspaceIdFromRequest(request), () => handleGET(...args));
}
