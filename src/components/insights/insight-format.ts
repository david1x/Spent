import type { useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { formatCurrency } from "@/lib/formatters";
import { translateCategoryName } from "@/lib/i18n-data";
import type { Insight, RecurringCadence } from "@/lib/insights-types";
import { bcpFor, formatWhole, parseLocalDate } from "@/components/home/home-format";

export type InsightsT = ReturnType<typeof useTranslations<"insights">>;
export type CategoryT = ReturnType<typeof useTranslations<"categoriesSeeded">>;

/** Whole shekels from ₪1,000 up; agorot below, unless they're zero. */
export function money(n: number, locale: Locale): string {
  if (Math.abs(n) >= 1000) return formatWhole(n, locale);
  const s = formatCurrency(n, "ILS", locale);
  return s.replace(/[.,]00$/, "");
}

/** "12 Nov", with the year when it isn't this year. */
export function day(iso: string, locale: Locale, opts: Intl.DateTimeFormatOptions = {}): string {
  const d = parseLocalDate(iso);
  const withYear = d.getFullYear() !== new Date().getFullYear();
  return d.toLocaleDateString(bcpFor(locale), {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    ...opts,
  });
}

export function monthYear(iso: string, locale: Locale): string {
  return parseLocalDate(iso).toLocaleDateString(bcpFor(locale), { month: "long", year: "numeric" });
}

/** "January", for a finding about a month near today. */
function month(iso: string, locale: Locale): string {
  return parseLocalDate(iso).toLocaleDateString(bcpFor(locale), { month: "long" });
}

/** 0 is Sunday. */
function weekday(n: number, locale: Locale): string {
  // 4 January 2026 is a Sunday.
  return new Date(2026, 0, 4 + n).toLocaleDateString(bcpFor(locale), { weekday: "long" });
}

export function cadenceLabel(c: RecurringCadence | string, t: InsightsT): string {
  return t(`cadence.${c}` as "cadence.monthly");
}

/** Keeps a name in its own direction inside a sentence of the other language. */
export function isolate(s: string): string {
  return "⁨" + s + "⁩";
}

function str(v: string | number | null | undefined): string {
  return v === null || v === undefined ? "" : String(v);
}

function num(v: string | number | null | undefined): number {
  return typeof v === "number" ? v : Number(v ?? 0);
}

/** Title and one-line explanation for a feed item, with the real numbers in it. */
export function insightText(
  insight: Insight,
  t: InsightsT,
  tCat: CategoryT,
  locale: Locale
): { title: string; detail: string } {
  const p = insight.params;
  const m = (k: string) => money(num(p[k]), locale);
  const d = (k: string) => day(str(p[k]), locale);
  const cat = (k: string) => isolate(translateCategoryName(str(p[k]), tCat));
  const merchant = isolate(str(p.merchant));
  switch (insight.type) {
    case "price_up":
      return {
        title: t("feed.price_up.title", { merchant }),
        detail: t("feed.price_up.detail", { from: m("from"), to: m("to"), since: d("since"), yearly: m("yearly") }),
      };
    case "price_down":
      return {
        title: t("feed.price_down.title", { merchant }),
        detail: t("feed.price_down.detail", { from: m("from"), to: m("to"), since: d("since"), yearly: m("yearly") }),
      };
    case "new_recurring":
      return {
        title: t("feed.new_recurring.title", { merchant }),
        detail: t("feed.new_recurring.detail", {
          amount: m("amount"),
          cadence: cadenceLabel(str(p.cadence), t),
          since: d("since"),
          yearly: m("yearly"),
        }),
      };
    case "missing_recurring":
      return {
        title: t("feed.missing_recurring.title", { merchant }),
        detail: t("feed.missing_recurring.detail", {
          amount: m("amount"),
          cadence: cadenceLabel(str(p.cadence), t),
          expected: d("expected"),
        }),
      };
    case "duplicate":
      return {
        title: t("feed.duplicate.title", { merchant }),
        detail: t("feed.duplicate.detail", { amount: m("amount"), first: d("first"), second: d("second") }),
      };
    case "forecast_over": {
      const source = str(p.source) || "target";
      return {
        title: t(`feed.forecast_over.title_${source}` as "feed.forecast_over.title_target"),
        detail: t(`feed.forecast_over.detail_${source}` as "feed.forecast_over.detail_target", {
          low: m("low"),
          high: m("high"),
          target: m("target"),
          end: d("end"),
        }),
      };
    }
    case "forecast_under":
      return {
        title: t("feed.forecast_under.title"),
        detail: t("feed.forecast_under.detail", { low: m("low"), high: m("high"), target: m("target"), end: d("end") }),
      };
    case "budget_pace":
      return num(p.over) === 1
        ? {
            title: t("feed.budget_pace.title_over", { category: cat("category") }),
            detail: t("feed.budget_pace.detail_over", { spent: m("spent"), budget: m("budget") }),
          }
        : {
            title: t("feed.budget_pace.title_pace", { category: cat("category") }),
            detail: t("feed.budget_pace.detail_pace", { spent: m("spent"), projected: m("projected"), budget: m("budget") }),
          };
    case "unusual_category":
      return {
        title: t("feed.unusual_category.title", { category: cat("category") }),
        detail: t("feed.unusual_category.detail", { amount: m("amount"), typical: m("typical") }),
      };
    case "large_charge":
      return {
        title:
          num(p.firstTime) === 1
            ? t("feed.large_charge.title_new", { merchant })
            : t("feed.large_charge.title", { merchant }),
        detail: p.category
          ? t("feed.large_charge.detail", { amount: m("amount"), date: d("date"), category: cat("category") })
          : t("feed.large_charge.detail_plain", { amount: m("amount"), date: d("date") }),
      };
    case "salary_late":
      return {
        title: t("feed.salary_late.title"),
        detail: t("feed.salary_late.detail", { merchant, day: num(p.day), typical: m("typical") }),
      };
    case "salary_changed": {
      const change = num(p.change);
      return {
        title: t(change > 0 ? "feed.salary_changed.title_up" : "feed.salary_changed.title_down", {
          pct: Math.round(Math.abs(change) * 100),
        }),
        detail: t("feed.salary_changed.detail", { last: m("last"), typical: m("typical") }),
      };
    }
    case "installments_ending":
      return {
        title: t("feed.installments_ending.title", { count: num(p.count) }),
        detail: t("feed.installments_ending.detail", { freed: m("freed"), from: d("from") }),
      };
    case "fees":
      return {
        title: t("feed.fees.title", { total: m("total") }),
        detail: t("feed.fees.detail", { lines: num(p.lines) }),
      };
    case "budget_suggest":
      return {
        title: t("feed.budget_suggest.title"),
        detail: t("feed.budget_suggest.detail", { count: num(p.count) }),
      };
    case "refund":
      return {
        title: t("feed.refund.title", { merchant }),
        detail: t("feed.refund.detail", { amount: m("amount"), date: d("date") }),
      };
    case "charged_after_cancel":
      return {
        title: t("feed.charged_after_cancel.title", { merchant }),
        detail: t("feed.charged_after_cancel.detail", { amount: m("amount"), date: d("date"), cancelledAt: d("cancelledAt") }),
      };
    case "season_category":
      return {
        title: t("feed.season_category.title", { category: cat("category"), month: month(str(p.month), locale) }),
        detail: t(num(p.years) === 2 ? "feed.season_category.detail_two" : "feed.season_category.detail", {
          month: month(str(p.month), locale),
          amount: m("amount"),
          usual: num(p.usual) < 50 ? t("feed.season_category.nothing") : t("feed.season_category.about", { amount: m("usual") }),
          perWeek: m("perWeek"),
        }),
      };
    case "season_month":
      return {
        title: t("feed.season_month.title", { month: month(str(p.month), locale) }),
        detail: t(p.category ? "feed.season_month.detail" : "feed.season_month.detail_plain", {
          amount: m("amount"),
          usual: m("usual"),
          category: cat("category"),
          perWeek: m("perWeek"),
        }),
      };
    case "holiday_ahead": {
      const holiday = t(`feed.holiday_ahead.${str(p.holiday)}` as "feed.holiday_ahead.passover");
      return {
        title: t("feed.holiday_ahead.title", { holiday, date: d("date") }),
        detail: t(p.category ? "feed.holiday_ahead.detail" : "feed.holiday_ahead.detail_plain", {
          extra: m("extra"),
          category: cat("category"),
          perWeek: m("perWeek"),
        }),
      };
    }
    case "big_charge_ahead":
      return {
        title: t("feed.big_charge_ahead.title", { merchant, amount: m("amount") }),
        detail: t(num(p.guess) === 1 ? "feed.big_charge_ahead.detail_guess" : "feed.big_charge_ahead.detail", {
          date: d("date"),
          perWeek: m("perWeek"),
        }),
      };
    case "category_up":
    case "category_down":
      return {
        title: t(`feed.${insight.type}.title`, { category: cat("category") }),
        detail: t(`feed.${insight.type}.detail`, { now: m("now"), then: m("then"), yearly: m("yearly") }),
      };
    case "small_purchases":
      return {
        title: t("feed.small_purchases.title", { total: m("total") }),
        detail: t(p.merchant ? "feed.small_purchases.detail_top" : "feed.small_purchases.detail", {
          count: num(p.count),
          limit: m("limit"),
          month: month(str(p.month), locale),
          merchant,
          times: num(p.times),
        }),
      };
    case "weekday_peak":
      return {
        title: t("feed.weekday_peak.title", { weekday: weekday(num(p.weekday), locale) }),
        detail: t("feed.weekday_peak.detail", { amount: m("amount"), other: m("other") }),
      };
    case "merchant_more":
      return {
        title: t("feed.merchant_more.title", { merchant }),
        detail: t("feed.merchant_more.detail", { count: num(p.count), amount: m("amount"), usual: m("usual") }),
      };
    case "spending_over_income":
      return {
        title: t("feed.spending_over_income.title"),
        detail: t("feed.spending_over_income.detail", { count: num(p.count), gap: m("gap") }),
      };
    case "kept_more":
    case "kept_less":
      return num(p.pct) < 0
        ? {
            title: t("feed.kept_less.title_minus", { month: month(str(p.month), locale) }),
            detail: t("feed.kept_less.detail_minus", { gap: money(-num(p.kept), locale), usual: num(p.usual) }),
          }
        : {
            title: t(`feed.${insight.type}.title`, { pct: num(p.pct), month: month(str(p.month), locale) }),
            detail: t(`feed.${insight.type}.detail`, { kept: m("kept"), usual: num(p.usual) }),
          };
    case "lowest_month":
      return {
        title: t("feed.lowest_month.title", { month: month(str(p.month), locale) }),
        detail: t("feed.lowest_month.detail", { amount: m("amount"), usual: m("usual"), count: num(p.count) }),
      };
    case "spare_money":
      return {
        title: t("feed.spare_money.title", { amount: m("amount") }),
        detail: t(num(p.saved) > 0 ? "feed.spare_money.detail_saved" : "feed.spare_money.detail", { earned: m("earned"), saved: m("saved"), high: m("high"), end: d("end") }),
      };
    case "small_subscriptions":
      return {
        title: t("feed.small_subscriptions.title", { yearly: m("yearly") }),
        detail: t("feed.small_subscriptions.detail", { count: num(p.count), monthly: m("monthly") }),
      };
    case "asset_goal_reached":
      return {
        title: t("feed.asset_goal_reached.title", { name: isolate(str(p.name)) }),
        detail: t("feed.asset_goal_reached.detail", { target: m("target") }),
      };
    case "asset_goal_behind":
      return {
        title: t("feed.asset_goal_behind.title", { name: isolate(str(p.name)) }),
        detail: t("feed.asset_goal_behind.detail", { missing: m("missing"), date: d("date"), needed: m("needed"), monthly: m("monthly") }),
      };
    case "asset_stale":
      return {
        title: t("feed.asset_stale.title", { count: num(p.count), name: isolate(str(p.name)) }),
        detail: t("feed.asset_stale.detail", { date: d("date") }),
      };
    case "saving_missing":
      return {
        title: t("feed.saving_missing.title"),
        detail: t("feed.saving_missing.detail", { usual: m("usual") }),
      };
    case "saved_share":
      return {
        title: t("feed.saved_share.title", { pct: num(p.pct) }),
        detail: t(p.usual === null ? "feed.saved_share.detail_plain" : "feed.saved_share.detail", { amount: m("amount"), usual: m("usual") }),
      };
    case "merchant_merge":
      return {
        title: t("feed.merchant_merge.title"),
        detail: t("feed.merchant_merge.detail", { a: isolate(str(p.a)), b: isolate(str(p.b)) }),
      };
  }
}
