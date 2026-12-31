"use client";

import { useState, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getSummary } from "@/lib/api";
import { addMonths } from "@/lib/formatters";
import { PageHeader } from "@/components/layout/app-shell";
import { HeroCard } from "./hero-card";
import { CategoryGrid } from "./category-grid";
import { SpendingSunburst } from "./spending-sunburst";
import { SpendingChanges } from "./spending-changes";
import { PeriodSelector } from "./period-selector";
import {
  DEFAULT_TREND_RANGE,
  MonthSpread,
  SpendingTrendView,
  TrendRangePicker,
  trendSpan,
  type TrendRange,
} from "./spending-trend";
import { SyncControl } from "@/components/layout/sync-control";
import { AINotConnectedBanner } from "@/components/ai-not-connected-banner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { CategoryViewMode, TrendUnit } from "@/lib/types";
import type { Locale } from "@/i18n/routing";
import { useAmountsHidden } from "@/components/layout/amounts-toggle";
import { useBudgetPeriod } from "@/components/layout/use-budget-period";
import {
  blockContaining,
  blockNumber,
  formatRangeLabel,
  type Period,
  periodRange,
  shiftBlock,
  type YearBlock,
} from "@/lib/period";
import { useStored, writeStored } from "@/lib/stored";

const VIEW_MODE_KEY = "spent.dashboard.viewMode";
const PAGE_VIEW_KEY = "spent.budgets.view";
const TREND_RANGE_KEY = "spent.budgets.trendRange";

type PageView = "month" | YearBlock | "trend";

const PAGE_VIEWS: PageView[] = ["month", "quarter", "half", "year", "trend"];

/** Bar sizes each stretch offers, the usual one first: three monthly bars say little about a quarter. */
const BLOCK_UNITS: Record<YearBlock, TrendUnit[]> = {
  quarter: ["week", "month"],
  half: ["month", "week"],
  year: ["month"],
};

const parseViewMode = (r: string): CategoryViewMode => (r === "expanded" ? "expanded" : "collapsed");
const parsePageView = (r: string): PageView => PAGE_VIEWS.find((v) => v === r) ?? "month";

function parseTrendRange(raw: string): TrendRange | null {
  try {
    const v = JSON.parse(raw) as TrendRange;
    if (v.kind === "last" && [6, 12, 24].includes(v.count)) return v;
    if (v.kind === "year" && Number.isInteger(v.year)) return v;
    if (v.kind === "custom" && /^\d{4}-\d{2}$/.test(v.from) && /^\d{4}-\d{2}$/.test(v.to)) return v;
  } catch {
    // Fall through to the default.
  }
  return null;
}

export function Dashboard() {
  // Re-render everything below when "Hide amounts" flips; the formatters read it.
  useAmountsHidden();
  const t = useTranslations("dashboard");
  const locale = useLocale() as Locale;
  const [selectedDate, setSelectedDate] = useState(new Date());
  const viewMode = useStored(VIEW_MODE_KEY, parseViewMode, "collapsed");
  const pageView = useStored(PAGE_VIEW_KEY, parsePageView, "month");
  const trendRange = useStored(TREND_RANGE_KEY, parseTrendRange, DEFAULT_TREND_RANGE);

  const changePageView = (view: PageView) => writeStored(PAGE_VIEW_KEY, view);
  const changeTrendRange = (range: TrendRange) =>
    writeStored(TREND_RANGE_KEY, JSON.stringify(range));
  const handleViewModeChange = useCallback(
    (mode: CategoryViewMode) => writeStored(VIEW_MODE_KEY, mode),
    []
  );

  const { from, to, label: monthLabel, startDay } = useBudgetPeriod(selectedDate, locale);
  const trend = pageView === "trend";
  const block: YearBlock | null = pageView === "month" || pageView === "trend" ? null : pageView;
  const stretch = block ? blockContaining(selectedDate, block, startDay) : null;
  const blockLabel = (span: Period) =>
    t(`blockLabel.${block ?? "year"}`, {
      number: block ? blockNumber(span, block) : 1,
      year: String(span.start.getFullYear()),
    });
  const stepBlock = (n: number) => {
    if (stretch && block) setSelectedDate(shiftBlock(stretch, block, n, startDay).start);
  };
  const before = stretch && block ? shiftBlock(stretch, block, -1, startDay) : null;
  const span = trendSpan(trendRange, startDay);
  const trendDays = periodRange(span);
  const trendLabel = formatRangeLabel(span.start, span.end, locale);

  const summaryQuery = useQuery({
    queryKey: ["summary", from, to],
    queryFn: () => getSummary({ from, to }),
    enabled: pageView === "month",
  });

  const summary = summaryQuery.data;

  return (
    <>
      <PageHeader
        title={t("pageTitle")}
        meta={trend ? trendLabel : stretch ? formatRangeLabel(stretch.start, stretch.end, locale) : monthLabel}
        actions={<SyncControl />}
        toolbar={
          <div className="flex w-full flex-wrap items-center justify-between gap-2 2xl:w-auto">
            <Tabs
              value={pageView}
              onValueChange={(v) => changePageView(parsePageView(String(v)))}
              className="max-sm:w-full"
            >
              <TabsList className="max-sm:w-full">
                {PAGE_VIEWS.map((v) => (
                  <TabsTrigger key={v} value={v} className="sm:px-2.5">
                    {t(`view.${v}`)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            {trend ? (
              <TrendRangePicker
                key={JSON.stringify(trendRange)}
                range={trendRange}
                onChange={changeTrendRange}
                label={trendLabel}
                startDay={startDay}
              />
            ) : stretch ? (
              <PeriodSelector
                label={blockLabel(stretch)}
                onPrev={() => stepBlock(-1)}
                onNext={() => stepBlock(1)}
                nextDisabled={stretch.end >= new Date()}
                prevLabel={t("previousStretch")}
                nextLabel={t("nextStretch")}
              />
            ) : (
              <PeriodSelector
                label={monthLabel}
                onPrev={() => setSelectedDate((d) => addMonths(d, -1))}
                onNext={() => setSelectedDate((d) => addMonths(d, 1))}
              />
            )}
          </div>
        }
      />

      <div className="space-y-6 p-4 md:p-6 lg:p-8">
        <AINotConnectedBanner />
        {trend ? (
          <SpendingTrendView
            view="trend"
            from={trendDays.from}
            to={trendDays.to}
            onOpenMonth={(day) => {
              setSelectedDate(day);
              changePageView("month");
            }}
          />
        ) : stretch && block ? (
          <SpendingTrendView
            key={block}
            view={block}
            {...periodRange(stretch)}
            units={BLOCK_UNITS[block]}
            previous={before ? { ...periodRange(before), label: blockLabel(before) } : undefined}
            onOpenMonth={(day) => {
              setSelectedDate(day);
              changePageView("month");
            }}
          />
        ) : (
        <>
        <HeroCard
          data={summary}
          loading={summaryQuery.isLoading}
          monthLabel={monthLabel}
          from={from}
          to={to}
        />

        <div className="grid gap-6 min-[1400px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <SpendingSunburst
            categories={summary?.categoriesWithData ?? []}
            periodTotal={summary?.periodTotal ?? 0}
            loading={summaryQuery.isLoading}
            from={from}
            to={to}
          />
          <SpendingChanges
            changes={summary?.changes}
            loading={summaryQuery.isLoading}
            from={from}
            to={to}
          />
        </div>

        <MonthSpread from={from} to={to} />

        <div className="flex items-center justify-end">
          <Tabs
            value={viewMode}
            onValueChange={(v) =>
              handleViewModeChange(v === "expanded" ? "expanded" : "collapsed")
            }
          >
            <TabsList>
              <TabsTrigger value="collapsed">{t("viewModeGrouped")}</TabsTrigger>
              <TabsTrigger value="expanded">{t("viewModeAll")}</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <CategoryGrid
          categories={summary?.categoriesWithData ?? []}
          loading={summaryQuery.isLoading}
          periodTotal={summary?.periodTotal ?? 0}
          from={from}
          to={to}
          viewMode={viewMode}
        />
        </>
        )}
      </div>
    </>
  );
}
