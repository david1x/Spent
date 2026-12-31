"use client";

import { useAccess } from "@/components/access-provider";
import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from "recharts";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Plus,
  HelpCircle,
  Check,
  ChevronDown,
  Pencil,
  type LucideIcon,
  CircleDot,
} from "lucide-react";
import {
  ShoppingBasket,
  UtensilsCrossed,
  TramFront,
  ShoppingBag,
  Ticket,
  HeartPulse,
  GraduationCap,
  Receipt,
  RefreshCw,
  Plane,
  Banknote,
  ArrowLeftRight,
  Shield,
  Home,
  Sparkles,
  Briefcase,
  Coffee,
  Dumbbell,
  PawPrint,
  Gift,
  Baby,
  TrendingUp,
  RotateCcw,
} from "lucide-react";
import {
  approveTransactionCategory,
  getCategories,
  getCategoryDetail,
  updateCategoryBudgetMode,
  type CategoryDetail,
} from "@/lib/api";
import { BudgetEditPopover } from "@/components/budget/budget-edit-popover";
import { useQuickAdd } from "@/components/manual/quick-add";
import { translateCategoryName } from "@/lib/i18n-data";
import type { Locale } from "@/i18n/routing";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { Switch } from "@/components/ui/switch";
import type { Category, TransactionWithCategory } from "@/lib/types";
import type { CategoryChildBreakdown } from "@/lib/api";
import { TransactionRowList, useTransactionRowActions } from "./transactions-table";
import { transactionName } from "@/lib/transaction-name";
import { HelpTip, type HelpTopic } from "@/components/ui/help-tip";

const ICON_MAP: Record<string, LucideIcon> = {
  "shopping-basket": ShoppingBasket,
  "utensils-crossed": UtensilsCrossed,
  "tram-front": TramFront,
  "shopping-bag": ShoppingBag,
  ticket: Ticket,
  "heart-pulse": HeartPulse,
  "graduation-cap": GraduationCap,
  receipt: Receipt,
  "refresh-cw": RefreshCw,
  plane: Plane,
  banknote: Banknote,
  "arrow-left-right": ArrowLeftRight,
  shield: Shield,
  home: Home,
  sparkles: Sparkles,
  "circle-dot": CircleDot,
  briefcase: Briefcase,
  coffee: Coffee,
  dumbbell: Dumbbell,
  "paw-print": PawPrint,
  gift: Gift,
  baby: Baby,
  "trending-up": TrendingUp,
  "rotate-ccw": RotateCcw,
};

/** Text and amounts in the reader's language. */
function useDetailText() {
  const t = useTranslations("budgetSheet");
  const tCat = useTranslations("categoriesSeeded");
  const locale = useLocale() as Locale;
  return {
    t,
    locale,
    money: (n: number) => formatCurrency(n, "ILS", locale),
    day: formatDate,
    category: (name: string) => translateCategoryName(name, tCat),
  };
}

interface BudgetDetailSheetProps {
  categoryId: number | null;
  from: string;
  to: string;
  onClose: () => void;
}

export function BudgetDetailSheet({
  categoryId,
  from,
  to,
  onClose,
}: BudgetDetailSheetProps) {
  const open = categoryId !== null;

  const detailQuery = useQuery({
    enabled: open && categoryId !== null,
    queryKey: ["category-detail", categoryId, from, to],
    queryFn: () => getCategoryDetail(categoryId as number, { from, to }),
  });

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="w-full p-0 data-[side=right]:w-full sm:max-w-xl! md:max-w-2xl! lg:max-w-[35vw]!"
      >
        {detailQuery.isLoading || !detailQuery.data ? (
          <DetailSkeleton />
        ) : (
          <DetailContent data={detailQuery.data} onLeave={onClose} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4 p-6">
      <Skeleton className="h-12 w-3/4" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

function DetailContent({ data, onLeave }: { data: CategoryDetail; onLeave: () => void }) {
  const { t, locale, money, day, category } = useDetailText();
  const tDash = useTranslations("dashboard");
  const quickAdd = useQuickAdd();
  const { readOnly } = useAccess();
  const queryClient = useQueryClient();
  // The same row menus and "apply to this merchant" toast as the Transactions page.
  const rows = useTransactionRowActions();
  const sameKindCategoriesQuery = useQuery({
    queryKey: ["categories", data.category.kind],
    queryFn: () => getCategories(data.category.kind),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["category-detail"] });
    queryClient.invalidateQueries({ queryKey: ["summary"] });
    queryClient.invalidateQueries({ queryKey: ["transactions"] });
    queryClient.invalidateQueries({ queryKey: ["transactions-summary"] });
  };

  const handleApprove = async (id: number) => {
    await approveTransactionCategory(id);
    invalidate();
  };
  const handleChangeCategory = async (id: number, categoryId: number) => {
    const txn = data.needsReviewTransactions.find((x) => x.id === id);
    if (txn) rows.actions.changeCategory(txn, categoryId);
  };

  const handleToggleMode = async (checked: boolean) => {
    await updateCategoryBudgetMode(
      data.category.id,
      checked ? "budgeted" : "tracking"
    );
    invalidate();
  };

  const Icon = ICON_MAP[data.category.icon ?? "circle-dot"] ?? CircleDot;
  const iconColor = shade(data.category.color);
  const pct = Math.min(100, Math.round(data.percentSpent));
  // A parent whose subcategories have budgets shows their sum, whatever its own mode.
  const isTracking =
    data.category.budgetMode === "tracking" && !(data.budgetSource === "rollup" && data.budget > 0);
  const over = data.budget > 0 && data.spent > data.budget;
  const prevMonth = new Date(`${data.period.from}T12:00:00`);
  prevMonth.setMonth(prevMonth.getMonth() - 1);
  const prevLabel =
    locale === "he" ? prevMonth.toLocaleDateString("he-IL", { month: "long" }) : data.prevPeriodLabel;

  const chartData = useMemo(
    () =>
      data.dailySpend.map((d) => ({
        day: d.date.slice(8, 10),
        amount: d.amount,
        date: d.date,
      })),
    [data.dailySpend]
  );

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <SheetHeader
        className="gap-3 p-6 pb-5"
        style={{ background: tint(data.category.color, 0.22) }}
      >
        <div className="flex items-center gap-3">
          <div
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-background/70"
          >
            <Icon className="h-5 w-5" style={{ color: iconColor }} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
              {data.category.kind === "income"
                ? t("incomeCategory")
                : t("expenseCategory")}
            </div>
            <SheetTitle className="truncate font-serif text-2xl font-normal">
              {category(data.category.name)}
            </SheetTitle>
          </div>
          {data.category.kind !== "income" && (
            <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <span>{t("budget")}</span>
              <Switch
                size="sm"
                checked={!isTracking}
                onCheckedChange={handleToggleMode}
              />
            </label>
          )}
        </div>

        {isTracking ? (
          <div className="mt-2 grid grid-cols-2 gap-3">
            <Stat label={t("spent")} value={money(data.spent)} />
            <Stat
              label={t("typical")}
              value={
                data.vsTypical && data.vsTypical.typical > 0
                  ? money(data.vsTypical.typical)
                  : "-"
              }
              sublabel={
                data.vsTypical && data.vsTypical.typical > 0
                  ? t("typicalDiff", {
                      diff: `${Math.round(data.vsTypical.percentDiff) >= 0 ? "+" : ""}${Math.round(data.vsTypical.percentDiff)}`,
                    })
                  : undefined
              }
            />
          </div>
        ) : (
          <>
            <div className="mt-2 grid grid-cols-3 gap-3">
              <Stat label={t("spent")} value={money(data.spent)} />
              <BudgetStat data={data} />
              <Stat
                label={over ? tDash("statusOver") : t("left")}
                value={money(Math.abs(data.budget - data.spent))}
              />
            </div>

            {data.budget > 0 && data.carriedOver != null && (
              <p className="text-xs text-muted-foreground tabular-nums">
                {Math.abs(data.carriedOver) < 0.5
                  ? tDash("carriedNone")
                  : tDash(data.carriedOver > 0 ? "carriedPlus" : "carriedMinus", {
                      amount: money(Math.abs(data.carriedOver)),
                    })}
              </p>
            )}

            {data.budget > 0 && (
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-background/40">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${pct}%`,
                    background: over ? "var(--status-over)" : data.category.color,
                  }}
                />
              </div>
            )}
          </>
        )}
      </SheetHeader>

      <div className="space-y-5 p-6 pt-3">
        {data.category.isParent && data.children && data.children.length > 0 && (
          <ChildrenBreakdownSection
            children={data.children}
            budgetSource={data.budgetSource}
            color={data.category.color}
          />
        )}
        {data.needsReviewCount > 0 && !readOnly && (
          <NeedsReviewSection
            transactions={data.needsReviewTransactions}
            categories={sameKindCategoriesQuery.data ?? []}
            onApprove={handleApprove}
            onChange={handleChangeCategory}
            color={data.category.color}
          />
        )}

        <div className="grid grid-cols-2 gap-3">
          <Card>
            <CardLabel help="budgetVsLast">{t("vsLast")}</CardLabel>
            <div className="mt-1 font-serif text-2xl tabular-nums">
              {data.prevSpent > 0
                ? (
                    <bdi dir="ltr">
                      {data.spent - data.prevSpent >= 0 ? "+" : "-"}
                      {money(Math.abs(data.spent - data.prevSpent))}
                    </bdi>
                  )
                : "-"}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {data.prevSpent > 0 ? (
                <>
                  {prevLabel}: {money(data.prevSpent)}
                  {data.vsLastMonth != null && (
                    <>
                      {" · "}
                      {t(data.vsLastMonth < 0 ? "lower" : "higher", { pct: Math.abs(Math.round(data.vsLastMonth)) })}
                    </>
                  )}
                </>
              ) : (
                t("noSpendLast")
              )}
            </div>
          </Card>

          <Card>
            <CardLabel help="budgetAvg">{t("avg")}</CardLabel>
            <div className="mt-1 font-serif text-2xl tabular-nums">
              {money(data.avgPerTransaction)}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {t("txCount", { count: data.transactionCount })}
            </div>
          </Card>
        </div>

        <Card>
          <CardLabel help="budgetDaily">{t("daily")}</CardLabel>
          <div className="mt-2 h-32">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                margin={{ top: 8, right: 0, bottom: 4, left: 0 }}
              >
                <XAxis
                  dataKey="day"
                  tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={20}
                />
                <Tooltip
                  cursor={{ fill: tint(data.category.color, 0.1) }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload as {
                      day: string;
                      amount: number;
                      date: string;
                    };
                    return (
                      <div className="rounded-md border bg-popover px-2 py-1 text-xs shadow-md">
                        <div className="font-medium">
                          {day(p.date)}
                        </div>
                        <div className="tabular-nums text-muted-foreground">
                          {money(p.amount)}
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="amount" radius={[3, 3, 0, 0]}>
                  {chartData.map((entry, i) => (
                    <Cell
                      key={i}
                      fill={
                        entry.amount > 0
                          ? shade(data.category.color)
                          : tint(data.category.color, 0.18)
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-medium">
              {t("transactions", { count: data.transactionCount })}
            </h3>
            {readOnly ? null : (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 gap-1 text-xs"
                onClick={() => {
                  // The sheet would sit over the dialog on phones.
                  onLeave();
                  quickAdd({
                    type: data.category.kind === "income" ? "income" : "expense",
                    categoryId: data.category.isParent ? undefined : data.category.id,
                  });
                }}
              >
                <Plus className="h-3.5 w-3.5" /> {t("add")}
              </Button>
            )}
          </div>
          <div className="overflow-hidden rounded-2xl border bg-card">
            {data.transactions.length === 0 ? (
              <div className="p-6 text-center text-sm text-muted-foreground">
                {t("empty")}
              </div>
            ) : (
              <TransactionRowList transactions={data.transactions} controller={rows} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function ChildrenBreakdownSection({
  children,
  budgetSource,
  color,
}: {
  children: CategoryChildBreakdown[];
  budgetSource: "own" | "rollup" | "leaf";
  color: string;
}) {
  const { t, money, category } = useDetailText();
  const banner = budgetSource === "own" ? t("ownBanner") : t("rollupBanner");
  return (
    <div
      className="space-y-3 rounded-2xl p-4"
      style={{ background: tint(color, 0.12) }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-medium">
          {t("subcategories", { count: children.length })}
        </h3>
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
          {budgetSource === "own" ? t("ownBudget") : t("rolledUp")}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">{banner}</p>
      <ul className="space-y-1.5">
        {children.map((c) => {
          const pct = Math.min(100, Math.round(c.percentSpent));
          return (
            <li
              key={c.id}
              className="flex items-center justify-between gap-3 rounded-xl bg-background/70 px-3 py-2"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: c.color }}
                />
                <span className="truncate text-sm font-medium">{category(c.name)}</span>
              </div>
              <div className="flex shrink-0 items-center gap-3 text-xs tabular-nums">
                <div className="text-end">
                  <div className="font-medium">{money(c.spent)}</div>
                  <div className="text-[10px] text-muted-foreground">
                    {c.budget > 0
                      ? t("of", { amount: money(c.budget) })
                      : c.budgetMode === "tracking"
                        ? t("tracking")
                        : t("noBudget")}
                  </div>
                </div>
                {c.budget > 0 && (
                  <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${pct}%`,
                        background: c.color,
                      }}
                    />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function NeedsReviewSection({
  transactions,
  categories,
  onApprove,
  onChange,
  color,
}: {
  transactions: TransactionWithCategory[];
  categories: Category[];
  onApprove: (id: number) => void;
  onChange: (id: number, categoryId: number) => void;
  color: string;
}) {
  const { t, money, day, category } = useDetailText();
  return (
    <div
      className="space-y-2 rounded-2xl p-4"
      style={{ background: tint(color, 0.12) }}
    >
      <div className="flex items-center gap-2">
        <HelpCircle
          className="h-4 w-4"
          style={{ color: "var(--status-heads-up-ink)" }}
        />
        <h3 className="text-sm font-medium">
          {t("review", { count: transactions.length })}
        </h3>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("reviewHint")}
      </p>
      <ul className="mt-2 space-y-2">
        {transactions.map((txn) => (
          <li
            key={txn.id}
            className="flex items-center justify-between gap-3 rounded-xl bg-background/70 p-3"
          >
            <div className="min-w-0 flex-1">
              <div className="break-words text-sm font-medium">
                <bdi>{transactionName(txn)}</bdi>
              </div>
              <div className="text-xs text-muted-foreground tabular-nums">
                {day(txn.date)} · {money(txn.chargedAmount)}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <DropdownMenu>
                <DropdownMenuTrigger
                  className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs hover:bg-accent"
                >
                  <Badge
                    variant="outline"
                    className="border-none p-0"
                    style={{
                      color: txn.categoryColor ?? undefined,
                    }}
                  >
                    {txn.categoryName ? category(txn.categoryName) : t("uncategorized")}
                  </Badge>
                  <ChevronDown className="h-3 w-3 text-muted-foreground" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto min-w-44 max-h-80">
                  {categories.map((cat) => (
                    <DropdownMenuItem
                      key={cat.id}
                      onClick={() => onChange(txn.id, cat.id)}
                    >
                      <div
                        className="me-2 size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="whitespace-nowrap">{category(cat.name)}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                onClick={() => onApprove(txn.id)}
              >
                <Check className="h-3.5 w-3.5" />
                {t("approve")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Stat({
  label,
  value,
  sublabel,
}: {
  label: string;
  value: string;
  sublabel?: string;
}) {
  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
        {label}
      </div>
      <div className="mt-0.5 font-serif text-xl tabular-nums">{value}</div>
      {sublabel && (
        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
          {sublabel}
        </div>
      )}
    </div>
  );
}

function BudgetStat({ data }: { data: CategoryDetail }) {
  const { t, money, category } = useDetailText();
  const rollup = data.budgetSource === "rollup";
  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
        {t("budget")}
      </div>
      <BudgetEditPopover
        categoryId={data.category.id}
        categoryName={category(data.category.name)}
        amount={data.budget}
        rollup={rollup}
        align="start"
        trigger={
          <button
            type="button"
            className="group mt-0.5 flex w-full cursor-pointer items-center gap-1.5 rounded-md text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            aria-label={t("editAmount")}
          >
            <span
              className={
                data.budget > 0
                  ? "font-serif text-xl tabular-nums"
                  : "text-sm font-medium underline-offset-4 group-hover:underline"
              }
            >
              {data.budget > 0 ? money(data.budget) : t("setBudget")}
            </span>
            <Pencil className="h-3 w-3 text-muted-foreground opacity-60 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
          </button>
        }
      />
      {data.isAutoBudget && data.budget > 0 && (
        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{t("auto")}</div>
      )}
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-border bg-card p-4">{children}</div>;
}

function CardLabel({ help, children }: { help: HelpTopic; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
      {children}
      <HelpTip topic={help} />
    </div>
  );
}

function tint(hex: string, opacity: number): string {
  const { r, g, b } = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

// Keeps the hue vivid: orange darkened the usual way turns brown.
function shade(hex: string): string {
  return `oklch(from ${hex} calc(l * 0.9) calc(c * 1.15) h)`;
}

function parseHex(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace("#", "");
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

