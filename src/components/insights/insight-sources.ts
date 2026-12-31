"use client";

import { useLocale, useTranslations } from "next-intl";
import type { BreakdownLine, BreakdownSpec } from "@/components/breakdown/breakdown";
import { useSources } from "@/components/breakdown/sources";
import type { Locale } from "@/i18n/routing";
import type { BudgetSuggestion, CommittedPeriod, CycleRecap, FeesSummary, ForecastRange, IncomeInfo, RecapDriver, RecurringSeries, UpcomingCharge } from "@/lib/insights-types";
import { translateCategoryName } from "@/lib/i18n-data";
import { addDays } from "@/lib/period";
import { day, money } from "./insight-format";

/** What the numbers of the Insights page are made of. */
export function useInsightSources() {
  const ti = useTranslations("insights");
  const tCat = useTranslations("categoriesSeeded");
  const locale = useLocale() as Locale;
  const sources = useSources();
  const { t, totalLine } = sources;
  const span = (p: { periodStart: string; periodEnd: string }) => ({ from: p.periodStart, to: p.periodEnd });
  const range = (from: number, to: number) => `${money(from, locale)}–${money(to, locale)}`;
  const spanText = (p: { periodStart: string; periodEnd: string }) => `${day(p.periodStart, locale)} – ${day(p.periodEnd, locale)}`;
  /** Insights count a purchase in full on its day, even one spread over months. */
  const spentIn = (p: { periodStart: string; periodEnd: string }, amount: number): BreakdownSpec => ({
    ...sources.spending(span(p), amount),
    rows: { of: "spending", ...span(p), whole: true },
  });

  const forecast = (data: ForecastRange) => {
    const base = data.spent + data.fixedRemaining;
    // Rows with a later date aren't in the forecast's figure yet.
    const spent = () => spentIn({ periodStart: data.periodStart, periodEnd: addDays(data.periodStart, data.dayOfPeriod - 1) }, data.spent);
    const fixed = (): BreakdownSpec => ({
      title: t("stillDue"),
      amount: data.fixedRemaining,
      help: "forecastFixed",
      lines: [
        ...data.fixedItems.map(
          (f, i): BreakdownLine => ({
            key: `${f.merchant}|${f.date}|${i}`,
            label: f.merchant,
            note: `${day(f.date, locale)} · ${t(f.installment ? "installmentWord" : "fixedWord")}`,
            amount: f.amount,
            open: () => sources.merchant(f.merchant, f.amount, "out"),
          })
        ),
        totalLine(data.fixedRemaining),
      ],
    });
    const everyday = (): BreakdownSpec => {
      const { rest } = data;
      const adjusted = rest !== null && Math.abs(rest.pace - 1) >= 0.01;
      return {
        title: t("everydayRange"),
        amount: data.mid - base,
        text: range(data.low - base, data.high - base),
        note: rest
          ? [t("everydayNote"), adjusted ? t("everydayPace", { start: rest.pace < 1 ? "slow" : "fast", pct: Math.round(rest.pace * 100) }) : null].filter(Boolean).join(" ")
          : t("everydayThin"),
        lines: rest?.periods.map((p) => ({ key: p.periodStart, label: spanText(p), amount: p.amount })),
      };
    };
    const targetAmount = data.target ?? 0;
    const target = (): BreakdownSpec => {
      if (data.targetSource === "target") return sources.target(span(data), targetAmount, data.spent, spent);
      if (data.targetSource === "budgets") {
        return {
          title: t("budgetTotal"),
          amount: targetAmount,
          lines: [
            { key: "spent", label: t("soFar"), amount: data.spent, open: spent },
            { key: "left", label: t(targetAmount >= data.spent ? "targetLeft" : "targetOver"), amount: Math.abs(targetAmount - data.spent), total: true },
          ],
          link: { href: "/budget", label: t("toBudget") },
        };
      }
      return {
        title: t("typicalMonth"),
        amount: targetAmount,
        note: t("medianNote"),
        lines: [...data.history].reverse().map((h) => ({
          key: h.periodStart,
          label: spanText(h),
          note: Math.abs(h.total - h.usual) >= 0.5 ? t("withOneTime", { amount: money(h.total, locale) }) : undefined,
          amount: h.usual,
          open: () => spentIn(h, h.total),
        })),
      };
    };
    const total = (): BreakdownSpec => ({
      title: ti("forecast.label"),
      amount: data.mid,
      text: range(data.low, data.high),
      help: "forecast",
      lines: [
        { key: "spent", label: ti("forecast.spent"), amount: data.spent, open: spent },
        { key: "fixed", label: ti("forecast.fixed"), amount: data.fixedRemaining, open: fixed },
        { key: "everyday", label: ti("forecast.everyday"), amount: data.mid - base, text: range(data.low - base, data.high - base), open: everyday },
        { ...totalLine(data.mid), text: range(data.low, data.high) },
      ],
    });
    return {
      spent,
      fixed,
      everyday,
      target,
      total,
      delta: (): BreakdownSpec => ({
        title: t("difference"),
        amount: Math.abs(data.mid - targetAmount),
        lines: [
          { key: "mid", label: ti("forecast.mid"), amount: data.mid, open: total },
          { key: "target", label: ti(`forecast.target_${data.targetSource ?? "typical"}`), amount: targetAmount, open: target },
          totalLine(Math.abs(data.mid - targetAmount), t("difference")),
        ],
      }),
    };
  };

  const charge = (i: UpcomingCharge): BreakdownSpec => {
    if (i.kind === "card_bill" && i.credentialId !== undefined) {
      return {
        title: ti("upcoming.cardBill", { card: i.merchant }),
        amount: i.amount,
        note: `${t("chargedOn", { date: sources.day(i.date) })} ${t("stillOpen")}`,
        rows: { of: "upcomingBill", credentialId: i.credentialId, date: i.date },
        link: { href: "/bills", label: t("toBills") },
      };
    }
    return sources.merchant(i.merchant, i.amount, i.kind === "income" ? "in" : "out", {
      note: [t("expectedOn", { date: sources.day(i.date) }), i.estimated ? t("estimate") : null].filter(Boolean).join(" "),
    });
  };

  const direction = (s: RecurringSeries) => (s.direction === "income" ? "in" : "out");
  const series = (s: RecurringSeries) => sources.merchant(s.merchant, s.typical, direction(s), s.variable ? { text: range(s.min, s.max), note: t("usually", { amount: money(s.typical, locale) }) } : {});
  const annual = (s: RecurringSeries): BreakdownSpec => ({
    title: `${s.merchant} · ${t("yearly")}`,
    amount: s.annual,
    note: t("yearlyNote"),
    lines: [
      { key: "each", label: t("perTime"), amount: s.typical, open: () => series(s) },
      { key: "times", label: t("timesInYear"), amount: 0, text: String(Math.round(s.annual / Math.max(0.01, s.typical))) },
      totalLine(s.annual),
    ],
  });

  return {
    ...sources,
    forecast,
    charge,
    series,
    annual,
    upcoming: (items: UpcomingCharge[], amount: number): BreakdownSpec => ({
      title: t("nextDays"),
      amount,
      note: t("nextDaysNote"),
      lines: [
        ...items.map((i, n) => ({
          key: `${i.merchant}|${i.date}|${n}`,
          label: i.merchant,
          note: [day(i.date, locale), ti(`upcoming.kind.${i.kind}`), i.estimated ? t("about") : null].filter(Boolean).join(" · "),
          amount: i.amount,
          open: () => charge(i),
        })),
        totalLine(amount),
      ],
    }),
    yearly: (list: RecurringSeries[], title: string, amount: number): BreakdownSpec => ({
      title,
      amount,
      note: t("yearlyNote"),
      lines: [
        ...[...list]
          .sort((a, b) => b.annual - a.annual)
          .map((s) => ({
            key: s.key,
            label: s.merchant,
            swatch: s.categoryColor ?? undefined,
            note: t("timesAYear", { amount: money(s.typical, locale), count: Math.round(s.annual / Math.max(0.01, s.typical)) }),
            amount: s.annual,
            open: () => annual(s),
          })),
        totalLine(amount),
      ],
    }),
    committed: (p: CommittedPeriod): BreakdownSpec => ({
      title: t("committedTitle"),
      amount: p.installments + p.recurring,
      help: "committed",
      lines: [
        ...p.plans.map((plan, i) => ({
          key: `p|${plan.merchant}|${i}`,
          label: plan.merchant,
          note: t("installmentWord"),
          amount: plan.amount,
          open: () => sources.merchant(plan.merchant, plan.amount, "out"),
        })),
        ...p.items.map((item, i) => ({
          key: `r|${item.merchant}|${i}`,
          label: item.merchant,
          note: [day(item.date, locale), t("fixedWord"), item.variable ? t("about") : null].filter(Boolean).join(" · "),
          amount: item.amount,
          open: () => sources.merchant(item.merchant, item.amount, "out"),
        })),
        totalLine(p.installments + p.recurring),
      ],
    }),
    recap: (r: CycleRecap) => {
      const spent = () => spentIn(r, r.spent);
      const income = (): BreakdownSpec => ({ ...sources.income(span(r), r.income), rows: { of: "income", ...span(r), whole: true } });
      const category = (d: RecapDriver): BreakdownSpec =>
        sources.inCategory(span(r), d.amount, d.name ? translateCategoryName(d.name, tCat) : t("uncategorized"), d.categoryId ?? "none", true);
      return {
        spent,
        income,
        category,
        net: (): BreakdownSpec => ({
          title: ti("recap.net"),
          amount: r.net,
          help: "recapNet",
          sum: true,
          lines: [
            { key: "income", label: t("income"), amount: r.income, open: income },
            { key: "spent", label: t("spending"), amount: -r.spent, open: spent },
            totalLine(r.net),
          ],
        }),
        delta: (d: RecapDriver): BreakdownSpec => ({
          title: `${d.name ? translateCategoryName(d.name, tCat) : t("uncategorized")} · ${t("difference")}`,
          amount: d.delta,
          sum: true,
          lines: [
            { key: "amount", label: spanText(r), amount: d.amount, open: () => category(d) },
            { key: "typical", label: t("typicalThere"), amount: -d.typical },
            totalLine(d.delta, t("difference")),
          ],
        }),
      };
    },
    fees: (f: FeesSummary): BreakdownSpec => ({ title: ti("fees.label"), amount: f.total12m, note: t("feesNote"), rows: { of: "fees" } }),
    fee: (merchant: string, amount: number): BreakdownSpec => ({ title: merchant, amount, rows: { of: "fees", merchant } }),
    foreign: (f: FeesSummary): BreakdownSpec => ({ title: t("foreign"), amount: f.foreignSpend12m, rows: { of: "foreign" } }),
    salary: (i: IncomeInfo, amount: number, note?: string) => sources.merchant(i.merchant, amount, "in", { note }),
    typical: (s: BudgetSuggestion): BreakdownSpec => ({
      title: `${translateCategoryName(s.name, tCat)} · ${t("typicalMonth")}`,
      amount: s.median,
      note: t("medianNote"),
      lines: s.periods.map((p) => ({
        key: p.periodStart,
        label: spanText(p),
        amount: p.amount,
      })),
    }),
  };
}
