"use client";

import {
  ArrowLeftRight,
  CalendarClock,
  CalendarHeart,
  CalendarRange,
  CircleAlert,
  CircleCheck,
  Coins,
  Info,
  type LucideIcon,
  PiggyBank,
  Plane,
  RefreshCw,
  Repeat,
  Store,
  Target,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Trophy,
} from "lucide-react";
import { useLocale } from "next-intl";
import type { Locale } from "@/i18n/routing";
import type { Insight, InsightSeverity, InsightSpark, InsightType } from "@/lib/insights-types";
import { bcpFor, parseLocalDate } from "@/components/home/home-format";
import { cn } from "@/lib/utils";
import { money } from "./insight-format";

const SEVERITY: Record<InsightSeverity, { Icon: LucideIcon; ink: string }> = {
  alert: { Icon: CircleAlert, ink: "var(--status-over)" },
  warn: { Icon: TriangleAlert, ink: "var(--status-heads-up-ink)" },
  info: { Icon: Info, ink: "var(--primary)" },
  good: { Icon: CircleCheck, ink: "var(--status-on-track)" },
};

/** Findings about time and habits get a picture of their own; the rest show how urgent they are. */
const ICONS: Partial<Record<InsightType, LucideIcon>> = {
  season_category: Plane,
  season_month: CalendarRange,
  holiday_ahead: CalendarHeart,
  big_charge_ahead: CalendarClock,
  installments_ending: CalendarClock,
  category_up: TrendingUp,
  category_down: TrendingDown,
  small_purchases: Coins,
  small_subscriptions: Repeat,
  weekday_peak: CalendarRange,
  merchant_more: Store,
  spending_over_income: ArrowLeftRight,
  kept_more: PiggyBank,
  kept_less: PiggyBank,
  spare_money: PiggyBank,
  lowest_month: Trophy,
  asset_goal_reached: Trophy,
  asset_goal_behind: Target,
  asset_stale: RefreshCw,
  saving_missing: PiggyBank,
  saved_share: PiggyBank,
};

export function InsightIcon({ insight, large = false }: { insight: Insight; large?: boolean }) {
  const { Icon: fallback, ink } = SEVERITY[insight.severity];
  // A plane only for the category it fits.
  const known = insight.type === "season_category" && !/travel|vacation|trip|flight/i.test(String(insight.params.category));
  const Icon = known ? CalendarRange : (ICONS[insight.type] ?? fallback);
  return (
    <span
      className={cn("grid shrink-0 place-items-center rounded-xl", large ? "size-12" : "size-9")}
      style={{ color: ink, background: `color-mix(in oklab, ${ink} 12%, transparent)` }}
      aria-hidden
    >
      <Icon className={large ? "size-6" : "size-[18px]"} />
    </span>
  );
}

/** The finding as a few bars, the ones it talks about in color. */
export function InsightBars({ spark, large = false }: { spark: InsightSpark; large?: boolean }) {
  const locale = useLocale() as Locale;
  const { points, mark, markEnd = mark, unit } = spark;
  const top = Math.max(0, ...points.map((p) => p.value));
  const bottom = Math.min(0, ...points.map((p) => p.value));
  const range = top - bottom || 1;
  const name = (day: string, long: boolean) =>
    parseLocalDate(day).toLocaleDateString(
      bcpFor(locale),
      unit === "weekday"
        ? { weekday: long ? "long" : "narrow" }
        : long
          ? { month: "long", year: "numeric" }
          : { month: "short" }
    );
  const named = (i: number) => unit === "weekday" || i === 0 || i === mark || i === points.length - 1;

  return (
    <div className={large ? "w-full" : "w-32 sm:w-40"} aria-hidden>
      <div className={cn("flex", large ? "h-28 gap-1.5" : "h-11 gap-[3px]")}>
        {points.map((p, i) => {
          const marked = i >= mark && i <= markEnd;
          return (
            <div key={p.day} className="relative min-w-0 flex-1" title={`${name(p.day, true)}: ${p.value < 0 ? "−" : ""}${money(Math.abs(p.value), locale)}`}>
              <span
                className={cn("absolute inset-x-0 mx-auto max-w-9 rounded-[3px]", marked ? "bg-primary" : "bg-muted-foreground/25")}
                style={{
                  bottom: `${((Math.min(0, p.value) - bottom) / range) * 100}%`,
                  height: `max(2px, ${(Math.abs(p.value) / range) * 100}%)`,
                }}
              />
            </div>
          );
        })}
      </div>
      {large ? (
        <div className="mt-1.5 flex gap-1.5 text-[11px] text-muted-foreground">
          {points.map((p, i) => (
            <div key={p.day} className="relative h-4 min-w-0 flex-1 whitespace-nowrap">
              {named(i) ? (
                <span
                  className={cn(
                    "absolute start-1/2 ltr:-translate-x-1/2 rtl:translate-x-1/2",
                    i >= mark && i <= markEnd && "font-medium text-foreground"
                  )}
                >
                  {name(p.day, false)}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
