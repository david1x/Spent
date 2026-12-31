import "server-only";

import type { InsightRow } from "./data";
import type { ForecastRange, IncomeInfo, Insight, InsightSpark, RecurringSeries } from "@/lib/insights-types";
import { type Period, periodLength, shiftPeriod, toISODay } from "@/lib/period";
import { type CategoryCatalog, type CycleContext, pastPeriods } from "./cycles";
import { nextHolidays, previousHoliday } from "./holidays";
import { addDays, daysBetween, median } from "./math";
import { isExpected } from "./plans";

/**
 * Findings about time rather than single charges: expensive months and
 * holidays coming up, habits, and how the last months compare. Each one
 * needs enough history to be honest, says what it is based on, and leaves
 * out what the user marked one-time.
 */

interface Span {
  from: string;
  to: string;
}

const span = (p: Period): Span => ({ from: toISODay(p.start), to: toISODay(p.end) });
const inSpan = (r: InsightRow, s: Span) => r.bookDay >= s.from && r.bookDay <= s.to;

/** A charge this big is a one-off, not a habit. */
const HABIT_MAX = 1000;
/** Below this, a purchase is one nobody remembers making. */
const SMALL = 50;

/** Rounded the way a person would say it. */
function roughly(n: number): number {
  if (n >= 1000) return Math.round(n / 50) * 50;
  return Math.max(10, Math.round(n / 10) * 10);
}

/** What to put aside each week from today to have `amount` by `day`. */
function perWeek(amount: number, today: string, day: string): number {
  return roughly(amount / Math.max(1, daysBetween(today, day) / 7));
}

function sum(rows: InsightRow[]): number {
  let s = 0;
  for (const r of rows) s -= r.amount;
  return s;
}

function topBy(rows: InsightRow[], key: (r: InsightRow) => number | null): number | null {
  const totals = new Map<number, number>();
  for (const r of rows) {
    const k = key(r);
    if (k !== null) totals.set(k, (totals.get(k) ?? 0) - r.amount);
  }
  return [...totals.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export interface PatternInput {
  rows: InsightRow[];
  ctx: CycleContext;
  catalog: CategoryCatalog;
  series: RecurringSeries[];
  keys: Map<string, string>;
  forecast: ForecastRange | null;
  income: IncomeInfo | null;
  /** Already moved to savings this period. */
  saved: number;
}

const isPurchase = (r: InsightRow) => r.amount < 0;

export function patternInsights(input: PatternInput): Insight[] {
  const { rows, ctx } = input;
  // What the user chose to spend: no one-time expenses, bills or installments. Refunds stay in, to lower the sums.
  const usual = rows.filter((r) => r.counted && r.kind === "expense" && r.status === "completed" && !r.oneTime);
  const flexible = usual.filter((r) => !ctx.isFixed(r));
  return [
    // Two flights a year apart look like a yearly bill, but they're the very season to warn about.
    ...expensiveMonthsAhead(input, usual, usual.filter((r) => !ctx.isFixed(r) || isYearlyTreat(input, r))),
    ...holidaysAhead(input, flexible),
    ...bigChargesAhead(input, usual.filter(isPurchase)),
    ...categoryTrends(input, flexible),
    ...habits(input, flexible.filter(isPurchase)),
    ...balance(input),
    ...smallSubscriptions(input),
  ];
}

/** Bills people pay once a year, as opposed to a trip they happen to take each winter. */
const YEARLY_BILL = /ביטוח|ארנונה|רישוי|רשיון|רישיון|טסט|אגר[הת]|דמי חבר|מנוי שנתי|insurance|licen[cs]e|annual|yearly|membership/i;

function isYearlyBill(s: RecurringSeries): boolean {
  return s.essential || s.userCadence || s.occurrences >= 3 || YEARLY_BILL.test(`${s.merchant} ${s.categoryName ?? ""}`);
}

/** Matched as recurring only because it came back a year later, and nothing says it's a bill. */
function isYearlyTreat({ series, keys }: PatternInput, r: InsightRow): boolean {
  if (r.isInstallment) return false;
  const key = keys.get(r.description) ?? r.description;
  const own = series.filter((s) => s.direction === "expense" && s.merchantKey === key);
  return own.length > 0 && own.every((s) => s.cadence === "annual" && !isYearlyBill(s));
}

/**
 * "Next month is when you spend on trips": a category, or the whole month,
 * that was well above the rest of the year at this time last year (and the
 * year before, when there's data).
 */
function expensiveMonthsAhead({ ctx, catalog }: PatternInput, usual: InsightRow[], flexible: InsightRow[]): Insight[] {
  const out: Insight[] = [];
  const year = pastPeriods(ctx, 12);
  if (year.length < 11) return out;
  const seen = new Set<number>();

  for (const ahead of [1, 2]) {
    const coming = shiftPeriod(ctx.period, ahead, ctx.startDay);
    const lastYear = span(shiftPeriod(coming, -12, ctx.startDay));
    const yearBefore = span(shiftPeriod(coming, -24, ctx.startDay));
    if (lastYear.from < ctx.historyStart) continue;
    const start = toISODay(coming.start);
    // The spending is spread over that month, so the saving can be too.
    const end = toISODay(coming.end);
    const hasTwo = yearBefore.from >= ctx.historyStart;
    const others = year.filter((p) => p.from !== lastYear.from);
    const spark = (rowsOf: InsightRow[]): InsightSpark => {
      const spans = [...year].reverse();
      return {
        points: spans.map((p) => ({ day: p.from, value: Math.round(sum(rowsOf.filter((r) => inSpan(r, p)))) })),
        mark: spans.findIndex((p) => p.from === lastYear.from),
      };
    };

    const found: { id: number; extra: number }[] = [];
    const ids = new Set(flexible.filter((r) => inSpan(r, lastYear) && r.categoryId !== null).map((r) => r.categoryId!));
    for (const id of ids) {
      if (seen.has(id)) continue;
      const own = flexible.filter((r) => r.categoryId === id);
      const then = sum(own.filter((r) => inSpan(r, lastYear)));
      const twoYears = hasTwo ? sum(own.filter((r) => inSpan(r, yearBefore))) : 0;
      const normal = others.reduce((s, p) => s + sum(own.filter((r) => inSpan(r, p))), 0) / others.length;
      // High a year ago but ordinary the year before isn't a season.
      if (hasTwo && twoYears < Math.max(100, normal * 1.3)) continue;
      const expected = hasTwo ? (then + twoYears) / 2 : then;
      const extra = expected - normal;
      if (extra < (ahead === 1 ? 300 : 600) || expected < normal * 1.6) continue;
      const rank = others.filter((p) => sum(own.filter((r) => inSpan(r, p))) > then).length;
      if (rank > 2) continue;
      found.push({ id, extra });
      const cat = catalog.byId.get(id);
      out.push({
        id: `season_category:${id}:${start}`,
        type: "season_category",
        severity: "info",
        score: extra * (hasTwo ? 1.6 : 1.2) + 200,
        params: {
          category: cat?.name ?? "",
          month: start,
          amount: Math.round(expected),
          usual: Math.round(normal),
          years: hasTwo ? 2 : 1,
          perWeek: perWeek(extra, ctx.today, end),
          days: daysBetween(ctx.today, start),
        },
        link: { categoryId: id, from: lastYear.from, to: lastYear.to },
        spark: spark(own),
      });
    }
    found.sort((a, b) => b.extra - a.extra).forEach((f) => seen.add(f.id));

    // The month as a whole, unless one category already explains it.
    const then = sum(usual.filter((r) => inSpan(r, lastYear)));
    const normal = median(others.map((p) => sum(usual.filter((r) => inSpan(r, p)))));
    const extra = then - normal;
    const explained = found.reduce((s, f) => s + f.extra, 0);
    if (ahead === 1 && extra >= 1000 && then >= normal * 1.2 && explained < extra * 0.6) {
      const top = topBy(
        flexible.filter((r) => inSpan(r, lastYear)),
        (r) => r.categoryId
      );
      out.push({
        id: `season_month:${start}`,
        type: "season_month",
        severity: "info",
        score: extra * 1.1 + 200,
        params: {
          month: start,
          amount: Math.round(then),
          usual: Math.round(normal),
          category: top === null ? null : (catalog.byId.get(top)?.name ?? null),
          perWeek: perWeek(extra, ctx.today, end),
        },
        link: { from: lastYear.from, to: lastYear.to },
        spark: spark(usual),
      });
    }
  }
  // Two are a heads-up; more would be a lecture.
  const categories = out.filter((i) => i.type === "season_category").sort((a, b) => b.score - a.score);
  return [...out.filter((i) => i.type !== "season_category"), ...categories.slice(0, 2)];
}

/** The weeks around a holiday that cost more than ordinary ones last year. */
function holidaysAhead({ ctx, catalog }: PatternInput, flexible: InsightRow[]): Insight[] {
  const out: Insight[] = [];
  for (const h of nextHolidays(ctx.today, 45)) {
    const before = previousHoliday(h);
    const window: Span = { from: addDays(before, -h.daysBefore), to: addDays(before, h.daysAfter) };
    if (window.from < ctx.historyStart) continue;
    const length = daysBetween(window.from, window.to) + 1;
    const then = flexible.filter((r) => inSpan(r, window));
    // An ordinary stretch: the median of the same number of days across the year, away from the holiday.
    const stretches: number[] = [];
    for (let end = addDays(ctx.today, -1); ; end = addDays(end, -length)) {
      const s: Span = { from: addDays(end, -(length - 1)), to: end };
      if (s.from < ctx.historyStart || daysBetween(s.from, ctx.today) > 400) break;
      if (s.to < window.from || s.from > window.to) stretches.push(sum(flexible.filter((r) => inSpan(r, s))));
    }
    if (stretches.length < 6) continue;
    const normal = median(stretches);
    const amount = sum(then);
    const extra = amount - normal;
    if (extra < 400 || amount < normal * 1.25) continue;
    const top = topBy(then, (r) => r.categoryId);
    out.push({
      id: `holiday_ahead:${h.name}:${h.day}`,
      type: "holiday_ahead",
      severity: "info",
      score: extra * 1.4 + 250,
      params: {
        holiday: h.name,
        date: h.day,
        extra: roughly(extra),
        category: top === null ? null : (catalog.byId.get(top)?.name ?? null),
        perWeek: perWeek(extra, ctx.today, h.day),
      },
      link: { from: window.from, to: window.to },
    });
  }
  return out;
}

/** Large yearly or quarterly charges due soon, while there's time to put money aside. */
function bigChargesAhead({ ctx, series, keys }: PatternInput, usual: InsightRow[]): Insight[] {
  const out: Insight[] = [];
  const until = addDays(ctx.today, 60);
  const known = new Set(series.map((s) => s.merchantKey));
  for (const s of series) {
    if (s.direction !== "expense" || !s.counted || !isExpected(s)) continue;
    if (s.cadence !== "quarterly" && !(s.cadence === "annual" && isYearlyBill(s))) continue;
    if (s.typical < 400 || s.nextExpected <= addDays(ctx.today, 6) || s.nextExpected > until) continue;
    out.push({
      id: `big_charge_ahead:${s.key}:${s.nextExpected}`,
      type: "big_charge_ahead",
      severity: "info",
      score: s.typical * 0.8 + 150,
      params: {
        merchant: s.merchant,
        amount: Math.round(s.typical),
        date: s.nextExpected,
        cadence: s.cadence,
        guess: 0,
        perWeek: perWeek(s.typical, ctx.today, s.nextExpected),
      },
      link: { search: s.merchant },
      feedback: { key: s.key, action: "not_recurring" },
    });
  }
  for (const r of usual) {
    const due = addDays(r.day, 365);
    if (-r.amount < 400 || r.isInstallment || due <= addDays(ctx.today, 6) || due > until) continue;
    const key = keys.get(r.description) ?? r.description;
    if (known.has(key) || !YEARLY_BILL.test(`${r.description} ${r.categoryName ?? ""}`)) continue;
    if (usual.some((o) => o.id !== r.id && (keys.get(o.description) ?? o.description) === key)) continue;
    out.push({
      id: `big_charge_ahead:txn:${r.id}`,
      type: "big_charge_ahead",
      severity: "info",
      score: -r.amount * 0.6 + 100,
      params: {
        merchant: r.description,
        amount: Math.round(-r.amount),
        date: due,
        cadence: "annual",
        guess: 1,
        perWeek: perWeek(-r.amount, ctx.today, due),
      },
      link: { search: r.description, from: r.day, to: r.day },
    });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

/** Categories that settled at a new level: the last three periods against the ones before. */
function categoryTrends({ ctx, catalog }: PatternInput, flexible: InsightRow[]): Insight[] {
  const past = pastPeriods(ctx, 9);
  if (past.length < 6) return [];
  const recentSpans = past.slice(0, 3);
  const earlierSpans = past.slice(3);
  const out: Insight[] = [];
  const ids = new Set(flexible.filter((r) => r.categoryId !== null).map((r) => r.categoryId!));
  for (const id of ids) {
    const own = flexible.filter((r) => r.categoryId === id);
    const recent = recentSpans.map((p) => sum(own.filter((r) => inSpan(r, p))));
    const earlier = earlierSpans.map((p) => sum(own.filter((r) => inSpan(r, p))));
    const now = median(recent);
    const then = median(earlier);
    const diff = now - then;
    if (then < 100 || Math.abs(diff) < 150 || Math.abs(diff) < then * 0.2) continue;
    // Every one of the three has to be on the new side of the old level.
    if (!recent.every((v) => (diff > 0 ? v > then * 1.05 : v < then * 0.95))) continue;
    const spans = [...past].reverse();
    out.push({
      id: `${diff > 0 ? "category_up" : "category_down"}:${id}:${recentSpans[0].from}`,
      type: diff > 0 ? "category_up" : "category_down",
      severity: diff > 0 ? "warn" : "good",
      score: Math.abs(diff) * (diff > 0 ? 2.4 : 1.2),
      params: {
        category: catalog.byId.get(id)?.name ?? "",
        now: Math.round(now),
        then: Math.round(then),
        yearly: Math.round(Math.abs(diff) * 12),
        pct: Math.round((Math.abs(diff) / then) * 100),
      },
      link: { categoryId: id, from: recentSpans[2].from, to: recentSpans[0].to },
      spark: {
        points: spans.map((p) => ({ day: p.from, value: Math.round(sum(own.filter((r) => inSpan(r, p)))) })),
        mark: spans.length - 3,
        markEnd: spans.length - 1,
      },
    });
  }
  out.sort((a, b) => b.score - a.score);
  return [
    ...out.filter((i) => i.type === "category_up").slice(0, 2),
    ...out.filter((i) => i.type === "category_down").slice(0, 1),
  ];
}

/** How the everyday money goes: many small purchases, one costly weekday, a merchant visited more than usual. */
function habits({ ctx, keys }: PatternInput, flexible: InsightRow[]): Insight[] {
  const out: Insight[] = [];
  const { today } = ctx;

  const [last] = pastPeriods(ctx, 1);
  if (last) {
    const small = flexible.filter((r) => inSpan(r, last) && -r.amount < SMALL);
    const total = sum(small);
    if (small.length >= 15 && total >= 250) {
      const counts = new Map<string, { name: string; count: number }>();
      for (const r of small) {
        const k = keys.get(r.description) ?? r.description;
        const c = counts.get(k) ?? { name: r.description, count: 0 };
        c.count++;
        counts.set(k, c);
      }
      const top = [...counts.values()].sort((a, b) => b.count - a.count)[0];
      out.push({
        id: `small_purchases:${last.from}`,
        type: "small_purchases",
        severity: "info",
        score: total * 0.6,
        params: {
          month: last.from,
          count: small.length,
          total: Math.round(total),
          limit: SMALL,
          merchant: top && top.count >= 3 ? top.name : null,
          times: top?.count ?? 0,
        },
        link: { from: last.from, to: last.to },
      });
    }
  }

  // Thirteen whole weeks, so every weekday counts the same number of times.
  const quarter: Span = { from: addDays(today, -91), to: addDays(today, -1) };
  if (quarter.from >= ctx.historyStart) {
    const byDay = Array.from({ length: 7 }, () => 0);
    for (const r of flexible) {
      if (!inSpan(r, quarter) || -r.amount >= HABIT_MAX) continue;
      byDay[new Date(`${r.day}T12:00:00`).getDay()] -= r.amount;
    }
    const perDay = byDay.map((v) => v / 13);
    const top = perDay.indexOf(Math.max(...perDay));
    const rest = perDay.filter((_, i) => i !== top).reduce((s, v) => s + v, 0) / 6;
    if (rest > 0 && perDay[top] >= rest * 1.7 && perDay[top] - rest >= 80) {
      out.push({
        id: `weekday_peak:${top}:${today.slice(0, 7)}`,
        type: "weekday_peak",
        severity: "info",
        score: (perDay[top] - rest) * 1.5,
        params: { weekday: top, amount: Math.round(perDay[top]), other: Math.round(rest) },
        spark: {
          // Any Sunday will do: only the weekday's name is read from it.
          points: perDay.map((v, i) => ({ day: addDays("2026-01-04", i), value: Math.round(v) })),
          mark: top,
          unit: "weekday",
        },
      });
    }
  }

  // The last 30 days against the three 30-day stretches before them.
  const month: Span = { from: addDays(today, -29), to: today };
  const before: Span = { from: addDays(today, -119), to: addDays(today, -30) };
  if (before.from >= ctx.historyStart) {
    const byMerchant = new Map<string, { name: string; now: InsightRow[]; then: InsightRow[] }>();
    for (const r of flexible) {
      const now = inSpan(r, month);
      if (!now && !inSpan(r, before)) continue;
      const k = keys.get(r.description) ?? r.description;
      const m = byMerchant.get(k) ?? { name: r.description, now: [], then: [] };
      (now ? m.now : m.then).push(r);
      m.name = r.description;
      byMerchant.set(k, m);
    }
    const spikes = [...byMerchant.values()]
      .map((m) => ({ ...m, amount: sum(m.now), usual: sum(m.then) / 3 }))
      .filter((m) => m.now.length >= 4 && m.then.length >= 3 && m.amount - m.usual >= 200 && m.amount >= m.usual * 1.8)
      .sort((a, b) => b.amount - b.usual - (a.amount - a.usual));
    for (const m of spikes.slice(0, 1)) {
      out.push({
        id: `merchant_more:${keys.get(m.name) ?? m.name}:${today.slice(0, 7)}`,
        type: "merchant_more",
        severity: "info",
        score: (m.amount - m.usual) * 1.4,
        params: {
          merchant: m.name,
          count: m.now.length,
          amount: Math.round(m.amount),
          usual: Math.round(m.usual),
        },
        link: { search: m.name, from: month.from, to: month.to },
      });
    }
  }
  return out;
}

/** What's left after spending: last period against earlier ones, and what this one may leave. */
function balance({ rows, ctx, forecast, income, saved }: PatternInput): Insight[] {
  const out: Insight[] = [];
  const past = pastPeriods(ctx, 7).map((p) => {
    const own = rows.filter((r) => r.counted && r.status === "completed" && !r.oneTime && inSpan(r, p));
    const earned = own.filter((r) => r.kind === "income").reduce((s, r) => s + r.amount, 0);
    const spent = sum(own.filter((r) => r.kind === "expense"));
    return { ...p, earned, spent, rate: earned > 0 ? (earned - spent) / earned : null };
  });
  const last = past[0];
  const known = past.filter((p) => p.rate !== null);
  const spark: InsightSpark = {
    points: [...past].reverse().map((p) => ({ day: p.from, value: Math.round(p.earned - p.spent) })),
    mark: past.length - 1,
  };

  if (last && known.length === past.length && past.length >= 4) {
    const usual = median(past.slice(1).map((p) => p.rate as number));
    const over = past.slice(0, 3).filter((p) => p.spent > p.earned);
    if (last.spent > last.earned && over.length >= 2) {
      out.push({
        id: `spending_over_income:${last.from}`,
        type: "spending_over_income",
        severity: "alert",
        score: over.reduce((s, p) => s + p.spent - p.earned, 0) * 1.5 + 400,
        params: { count: over.length, gap: Math.round(over.reduce((s, p) => s + p.spent - p.earned, 0)) },
        link: { from: last.from, to: last.to },
        spark,
      });
    } else if (Math.abs((last.rate as number) - usual) >= 0.07 && last.earned >= 1000) {
      const more = (last.rate as number) > usual;
      out.push({
        id: `kept:${last.from}`,
        type: more ? "kept_more" : "kept_less",
        severity: more ? "good" : "warn",
        score: Math.abs((last.rate as number) - usual) * last.earned * (more ? 0.7 : 1.2),
        params: {
          month: last.from,
          pct: Math.round((last.rate as number) * 100),
          usual: Math.round(usual * 100),
          kept: Math.round(last.earned - last.spent),
        },
        link: { from: last.from, to: last.to },
        spark,
      });
    }
    const totals = past.map((p) => p.spent);
    if (totals.length >= 6 && totals.slice(1).every((v) => v > totals[0] * 1.03)) {
      out.push({
        id: `lowest_month:${last.from}`,
        type: "lowest_month",
        severity: "good",
        score: (median(totals.slice(1)) - totals[0]) * 0.8 + 100,
        params: {
          month: last.from,
          amount: Math.round(totals[0]),
          usual: Math.round(median(totals.slice(1))),
          count: totals.length,
        },
        link: { from: last.from, to: last.to },
        spark: { points: [...past].reverse().map((p) => ({ day: p.from, value: Math.round(p.spent) })), mark: past.length - 1 },
      });
    }
  }

  // Money that looks free once the salary is in and most of the period is behind.
  if (forecast && income?.status === "received" && forecast.dayOfPeriod >= periodLength(ctx.period) * 0.55) {
    const earned = rows
      .filter((r) => r.counted && r.kind === "income" && r.status === "completed" && r.bookDay >= forecast.periodStart && r.bookDay <= ctx.today)
      .reduce((s, r) => s + r.amount, 0);
    const aside = Math.max(0, Math.round(saved));
    const spare = earned - forecast.high - aside;
    if (spare >= 500) {
      out.push({
        id: `spare_money:${forecast.periodStart}`,
        type: "spare_money",
        severity: "good",
        score: spare * 0.35 + 150,
        params: { amount: roughly(spare), end: forecast.periodEnd, earned: Math.round(earned), high: forecast.high, saved: aside },
        link: { page: "savings" },
      });
    }
  }
  return out;
}

/** Charges small enough to forget, added up to a year. */
function smallSubscriptions({ series, ctx }: PatternInput): Insight[] {
  const small = series.filter(
    (s) =>
      s.direction === "expense" && s.counted && isExpected(s) && !s.essential && !s.variable && s.cadence === "monthly" && s.typical < 120
  );
  const yearly = small.reduce((s, x) => s + x.annual, 0);
  if (small.length < 3 || yearly < 1000) return [];
  // Comes back each quarter, not each day.
  const quarter = Math.floor((Number(ctx.today.slice(5, 7)) - 1) / 3) + 1;
  return [
    {
      id: `small_subscriptions:${ctx.today.slice(0, 4)}q${quarter}`,
      type: "small_subscriptions",
      severity: "info",
      score: yearly * 0.25,
      params: { count: small.length, monthly: Math.round(yearly / 12), yearly: Math.round(yearly) },
      link: { anchor: "recurring" },
    },
  ];
}
