"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { formatWhole } from "@/components/home/home-format";
import { translateCategoryName } from "@/lib/i18n-data";
import type { DashboardSummary } from "@/lib/types";
import type { Locale } from "@/i18n/routing";
import { HelpTip } from "@/components/ui/help-tip";
import { AmountButton, type BreakdownSource, type BreakdownSpec } from "@/components/breakdown/breakdown";
import { useSources } from "@/components/breakdown/sources";

interface HeroCardProps {
  data: DashboardSummary | undefined;
  loading: boolean;
  monthLabel: string;
  from: string;
  to: string;
}

type PaceVerdict =
  | "overBudget"
  | "headsUp"
  | "wellUnder"
  | "ahead"
  | "onSchedule"
  | "noBudget";

function computeVerdict(
  budgetedSpent: number,
  totalBudget: number,
  timeElapsedPercent: number,
): PaceVerdict {
  if (totalBudget <= 0) return "noBudget";
  const pctSpent = (budgetedSpent / totalBudget) * 100;
  if (pctSpent > 100) return "overBudget";
  const delta = pctSpent - timeElapsedPercent;
  if (delta >= 25) return "headsUp";
  if (delta <= -25) return "wellUnder";
  if (delta <= -10) return "ahead";
  return "onSchedule";
}

export function HeroCard({ data, loading, monthLabel, from, to }: HeroCardProps) {
  const t = useTranslations("dashboard");
  const tCat = useTranslations("categoriesSeeded");
  const locale = useLocale() as Locale;
  const sources = useSources();

  if (loading || !data) {
    return (
      <div className="rounded-3xl border border-border bg-card p-8">
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const {
    periodTotal,
    budgetedSpent,
    totalBudget,
    timeElapsedPercent,
    daysUntilPayday,
    todayLabel,
    categoriesWithData,
    typicalMonthly,
  } = data;
  const hasBudget = totalBudget > 0;

  const parentIdsWithRollup = new Set(
    categoriesWithData.filter((c) => c.isParent).map((c) => c.categoryId)
  );
  const sorted = [...categoriesWithData]
    .filter(
      (c) =>
        c.spent > 0 &&
        (c.isParent ||
          c.parentId == null ||
          !parentIdsWithRollup.has(c.parentId))
    )
    .sort((a, b) => b.spent - a.spent);
  const topFour = sorted.slice(0, 4);
  const rest = sorted.slice(4);
  const restTotal = rest.reduce((sum, c) => sum + c.spent, 0);
  const categorized = sorted.reduce((sum, c) => sum + c.spent, 0);
  // Under a shekel is rounding, not spending with no category.
  const uncategorized = periodTotal - categorized >= 1 ? periodTotal - categorized : 0;
  const grandTotal = categorized + uncategorized;

  const range = { from, to };
  /** One category; a group opens as the categories in it. */
  const ofCategory = (c: (typeof sorted)[number]) => (): BreakdownSpec => {
    const name = translateCategoryName(c.categoryName, tCat);
    const inside = c.isParent ? categoriesWithData.filter((x) => x.parentId === c.categoryId) : [];
    return sources.inCategory(range, c.spent, name, [c.categoryId, ...inside.map((x) => x.categoryId)]);
  };
  const ofSpent = () => sources.spending(range, periodTotal);
  const ofBudget = () => sources.target(range, totalBudget, budgetedSpent);
  const ofGap = () =>
    budgetedSpent > totalBudget
      ? sources.targetGap(range, totalBudget, budgetedSpent)
      : sources.schedule(range, totalBudget, budgetedSpent, totalBudget * (timeElapsedPercent / 100), `${Math.round(timeElapsedPercent)}%`);
  const ofRest = (): BreakdownSpec => ({
    title: sources.t("moreCategories"),
    amount: restTotal,
    lines: rest.map((c) => ({
      key: String(c.categoryId),
      label: translateCategoryName(c.categoryName, tCat),
      swatch: c.categoryColor,
      amount: c.spent,
      open: ofCategory(c),
    })),
  });

  const legend = [
    ...topFour.map((c) => ({
      of: ofCategory(c),
      name: translateCategoryName(c.categoryName, tCat),
      color: c.categoryColor,
      amount: c.spent,
      pct: grandTotal > 0 ? (c.spent / grandTotal) * 100 : 0,
    })),
    ...(rest.length > 0
      ? [
          {
            of: ofRest,
            name: t("moreCategories", { count: rest.length }),
            color: "#9AA4B2",
            amount: restTotal,
            pct: grandTotal > 0 ? (restTotal / grandTotal) * 100 : 0,
          },
        ]
      : []),
    ...(uncategorized > 0
      ? [
          {
            of: () => sources.inCategory(range, uncategorized, t("uncategorized"), "none"),
            name: t("uncategorized"),
            color: "var(--muted-foreground)",
            amount: uncategorized,
            pct: (uncategorized / grandTotal) * 100,
          },
        ]
      : []),
  ];

  const verdict = computeVerdict(budgetedSpent, totalBudget, timeElapsedPercent);
  const todayPhrase = useTodayPhrase(todayLabel, locale);

  const ctaLabel = typicalMonthly
    ? t("setMonthlyTargetWithTypical", {
        amount: formatWhole(typicalMonthly, locale),
      })
    : t("setMonthlyTarget");

  const body = (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        {hasBudget ? <HelpTip topic="budgetGauge" className="me-1.5 align-[-3px]" /> : null}
        {todayPhrase}
        {daysUntilPayday !== null && (
          <>
            {" · "}
            {t("youHavePaydayPrefix")}{" "}
            <span className="font-medium text-foreground">
              {daysUntilPayday}{" "}
              {daysUntilPayday === 1 ? t("daysOne") : t("daysOther")}
            </span>{" "}
            {t("untilPayday")}
          </>
        )}
      </p>
      <h2 className="text-2xl leading-snug font-semibold tracking-tight text-balance md:text-3xl lg:text-[2.5rem] lg:leading-[1.15]">
        <HeroPhrase
          hasBudget={hasBudget}
          verdict={verdict}
          monthLabel={monthLabel}
          displaySpent={hasBudget ? budgetedSpent : periodTotal}
          totalBudget={totalBudget}
          locale={locale}
          ofSpent={ofSpent}
          ofBudget={ofBudget}
        />
      </h2>
      {legend.length > 0 && (
        <div className="space-y-3 pt-2">
          <StackedBar legend={legend} />
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {legend.map((seg) => (
              <div key={seg.name} className="flex items-center gap-2">
                <div
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="font-medium">{seg.name}</span>
                <span className="tabular-nums text-muted-foreground">
                  <AmountButton of={seg.of}>{formatWhole(seg.amount, locale)}</AmountButton> {"·"}{" "}
                  {Math.round(seg.pct)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {!hasBudget && (
        <div className="pt-1">
          <Link
            href="/settings/general#section-monthly-target"
            className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {ctaLabel}
          </Link>
        </div>
      )}
    </div>
  );

  return (
    <div className="relative overflow-hidden rounded-3xl border border-border bg-card p-6 md:p-8 lg:p-10">
      {hasBudget ? (
        <div className="grid gap-6 md:grid-cols-[200px_1fr] md:gap-10 lg:grid-cols-[240px_1fr]">
          <div className="flex flex-col items-center justify-center gap-2">
            <PaceGauge
              periodTotal={periodTotal}
              budgetedSpent={budgetedSpent}
              totalBudget={totalBudget}
              timeElapsedPercent={timeElapsedPercent}
              verdict={verdict}
              locale={locale}
              ofSpent={ofSpent}
              ofBudget={ofBudget}
              ofGap={ofGap}
            />
          </div>
          {body}
        </div>
      ) : (
        body
      )}
    </div>
  );
}

function useTodayPhrase(serverLabel: string, locale: Locale): string {
  // Re-format today's date in the current locale so Hebrew users see Hebrew.
  // The server passed a snapshot, but we re-derive from `new Date()` for the locale.
  try {
    const fmt = new Intl.DateTimeFormat(locale === "he" ? "he-IL" : "en-IL", {
      weekday: "long",
      month: "long",
      day: "numeric",
    });
    return fmt.format(new Date());
  } catch {
    return serverLabel;
  }
}

function HeroPhrase({
  hasBudget,
  verdict,
  monthLabel,
  displaySpent,
  totalBudget,
  locale,
  ofSpent,
  ofBudget,
}: {
  hasBudget: boolean;
  verdict: PaceVerdict;
  monthLabel: string;
  displaySpent: number;
  totalBudget: number;
  locale: Locale;
  ofSpent: BreakdownSource;
  ofBudget: BreakdownSource;
}) {
  const t = useTranslations("dashboard");
  const amount = formatWhole(displaySpent, locale);
  const budget = formatWhole(totalBudget, locale);
  const plain = { a: (chunks: ReactNode) => <AmountButton of={ofSpent}>{chunks}</AmountButton> };

  // A pay cycle's label is a date range ("8 Oct – 7 Nov"), which reads badly
  // mid-sentence, so cycles get their own wording.
  const isPayCycle = monthLabel.includes("–");
  if (!hasBudget) {
    return (
      <span>
        {isPayCycle
          ? t.rich("phraseSpentThisCycle", { amount, ...plain })
          : t.rich("phraseSpentThis", { amount, month: monthLabel, ...plain })}
      </span>
    );
  }

  const tail =
    verdict === "overBudget"
      ? t("phraseOver")
      : verdict === "headsUp"
        ? t("phraseHeadsUp")
        : verdict === "wellUnder"
          ? t("phraseWellUnder")
          : verdict === "ahead"
            ? t("phraseAhead")
            : t("phraseOnSchedule");

  const toneWord =
    verdict === "overBudget"
      ? t("wordOverBudget")
      : verdict === "headsUp"
        ? t("wordOverSchedule")
        : verdict === "wellUnder"
          ? t("wordWellUnder")
          : verdict === "ahead"
            ? t("wordAhead")
            : t("wordOnSchedule");

  const toneClass =
    verdict === "overBudget" || verdict === "headsUp"
      ? "text-[var(--status-over)]"
      : "text-[var(--status-on-track)]";

  const parts = {
    amount,
    budget,
    a: (chunks: ReactNode) => (
      <span className={toneClass}>
        <AmountButton of={ofSpent}>{chunks}</AmountButton>
      </span>
    ),
    b: (chunks: ReactNode) => <AmountButton of={ofBudget}>{chunks}</AmountButton>,
  };
  const renderLead = isPayCycle ? t.rich("phraseLeadCycle", parts) : t.rich("phraseLead", { ...parts, month: monthLabel });

  const tailParts = tail.split(toneWord);
  const renderTail =
    tailParts.length === 2 ? (
      <>
        {tailParts[0]}
        <span className={toneClass}>{toneWord}</span>
        {tailParts[1]}
      </>
    ) : (
      tail
    );

  return (
    <>
      {renderLead}
      {renderTail}
    </>
  );
}

function PaceGauge({
  periodTotal,
  budgetedSpent,
  totalBudget,
  timeElapsedPercent,
  verdict,
  locale,
  ofSpent,
  ofBudget,
  ofGap,
}: {
  periodTotal: number;
  budgetedSpent: number;
  totalBudget: number;
  timeElapsedPercent: number;
  verdict: PaceVerdict;
  locale: Locale;
  ofSpent: BreakdownSource;
  ofBudget: BreakdownSource;
  ofGap: BreakdownSource;
}) {
  const t = useTranslations("dashboard");
  const size = 200;
  const stroke = 18;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const cx = size / 2;
  const cy = size / 2;
  const hasBudget = totalBudget > 0;

  const fillPercent = hasBudget
    ? Math.min(100, Math.max(0, (budgetedSpent / totalBudget) * 100))
    : 0;
  const dash = (fillPercent / 100) * circumference;

  const pctSpent = hasBudget ? (budgetedSpent / totalBudget) * 100 : 0;
  const delta = pctSpent - timeElapsedPercent;
  const scheduleTarget = totalBudget * (timeElapsedPercent / 100);
  const scheduleGap = budgetedSpent - scheduleTarget;
  const overBudgetBy = Math.round(Math.max(0, budgetedSpent - totalBudget));

  const isOverBudget = pctSpent > 100;
  const isOver = isOverBudget || delta >= 25;
  const isAhead = delta <= -10;
  const ringColor = isOver ? "var(--status-over)" : "var(--status-on-track)";
  const verdictClass = isOver
    ? "text-[var(--status-over)]"
    : "text-[var(--status-on-track)]";

  let verdictText: string;
  if (!hasBudget) {
    verdictText = t("verdictSpentThisMonth");
  } else if (isOverBudget) {
    verdictText = t("verdictOverBudgetBy", {
      amount: formatWhole(overBudgetBy, locale),
    });
  } else if (delta >= 25) {
    verdictText = t("verdictOverSchedule", {
      amount: formatWhole(Math.abs(scheduleGap), locale),
    });
  } else if (isAhead) {
    verdictText = t("verdictAheadOfSchedule", {
      amount: formatWhole(Math.abs(scheduleGap), locale),
    });
  } else {
    verdictText = t("verdictOnSchedule");
  }

  const notchAngle = (timeElapsedPercent / 100) * 2 * Math.PI;
  const cosA = Math.cos(notchAngle);
  const sinA = Math.sin(notchAngle);
  const notchInnerR = radius - stroke / 2 - 2;
  const notchOuterR = radius + stroke / 2 + 2;
  const notchX1 = cx + notchInnerR * cosA;
  const notchY1 = cy + notchInnerR * sinA;
  const notchX2 = cx + notchOuterR * cosA;
  const notchY2 = cy + notchOuterR * sinA;

  void verdict;

  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke="var(--muted)"
          strokeWidth={stroke}
        />
        {hasBudget && (
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke={ringColor}
            strokeWidth={stroke}
            strokeDasharray={`${dash} ${circumference}`}
            strokeLinecap="round"
          />
        )}
        {hasBudget && (
          <line
            x1={notchX1}
            y1={notchY1}
            x2={notchX2}
            y2={notchY2}
            stroke="var(--foreground)"
            strokeOpacity={0.85}
            strokeWidth={3}
            strokeLinecap="round"
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center px-9 text-center">
        <div className="text-[1.6rem] leading-none font-semibold tracking-tight tabular-nums">
          <AmountButton of={ofSpent}>{formatWhole(hasBudget ? budgetedSpent : periodTotal, locale)}</AmountButton>
        </div>
        {hasBudget && (
          <div className="mt-1.5 text-[11px] text-muted-foreground tabular-nums">
            <AmountButton of={ofBudget}>{t("ofBudget", { amount: formatWhole(totalBudget, locale) })}</AmountButton>
          </div>
        )}
        <div
          className={`mt-1 text-xs ${hasBudget ? verdictClass : "text-muted-foreground"}`}
        >
          {/* How far from the target or from today's part of it. */}
          {hasBudget && verdictText !== t("verdictOnSchedule") ? <AmountButton of={ofGap}>{verdictText}</AmountButton> : verdictText}
        </div>
      </div>
    </div>
  );
}

function StackedBar({
  legend,
}: {
  legend: { name: string; color: string; pct: number }[];
}) {
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
      {legend.map((seg, i) => (
        <div
          key={i}
          style={{ width: `${seg.pct}%`, backgroundColor: seg.color }}
        />
      ))}
    </div>
  );
}
