"use client";

import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { ExpandableChart, TipBody } from "@/components/charts/chart-kit";
import { CardShell } from "@/components/home/card-shell";
import { formatMonthName } from "@/components/home/home-format";
import type { AssetsPayload, NetWorthPoint } from "@/lib/assets-types";
import { cn } from "@/lib/utils";
import { dayText, monthText, signed, whole } from "./asset-format";
import { StackedColumns, type Column } from "./stacked-columns";

const PARTS = [
  { key: "accounts", color: "var(--money-accounts)" },
  { key: "savings", color: "var(--money-savings)" },
  { key: "investments", color: "var(--money-invested)" },
] as const;

const totalOf = (p: NetWorthPoint) => p.accounts + p.savings + p.investments;

/** Everything the user has, in one number, what it's made of, and how it moved. */
export function NetWorthCard({ data }: { data: AssetsPayload }) {
  const t = useTranslations("savings.worth");
  const locale = useLocale() as Locale;
  const { totals, history } = data;
  const before = history.length > 1 ? history[history.length - 2] : null;
  const change = before ? totals.netWorth - totalOf(before) : 0;

  const columns: Column[] = history.map((p, i) => {
    const today = i === history.length - 1;
    const title = today ? t("today") : dayText(p.day, locale);
    const rows: Array<[string, string]> = [
      ...PARTS.map((part): [string, string] => [t(part.key), whole(p[part.key], locale)]),
      [t("total"), whole(totalOf(p), locale)],
    ];
    return {
      key: p.day,
      label: today ? t("now") : formatMonthName(p.day, locale, "short"),
      values: PARTS.map((part) => p[part.key]),
      tip: <TipBody title={title} rows={rows} />,
      description: `${title}: ${rows.map((r) => r.join(" ")).join(", ")}`,
    };
  });
  const colors = PARTS.map((p) => p.color);

  return (
    <CardShell label={t("label")} help="netWorth">
      <div className="font-serif text-[2.75rem] leading-none tracking-tight tabular-nums sm:text-[3.25rem]">
        <bdi dir="ltr">{whole(totals.netWorth, locale)}</bdi>
      </div>
      <p className="mt-2.5 text-[13px] text-muted-foreground">
        {before && Math.abs(change) >= 1
          ? t.rich(change > 0 ? "up" : "down", {
              amount: whole(Math.abs(change), locale),
              month: formatMonthName(before.day, locale),
              b: (chunks) => <b className="font-semibold text-foreground tabular-nums">{chunks}</b>,
            })
          : t("hint")}
      </p>

      <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 min-[420px]:grid-cols-3">
        {PARTS.map((part) => (
          <div key={part.key} className="flex min-w-0 items-baseline justify-between gap-2 min-[420px]:block">
            <dt className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
              <i className="size-2.5 shrink-0 rounded-[3px]" style={{ background: part.color }} aria-hidden />
              <span className="truncate">{t(part.key)}</span>
            </dt>
            <dd className="text-[15px] font-semibold tabular-nums min-[420px]:mt-0.5 min-[420px]:ps-4">
              <bdi dir="ltr">{whole(totals[part.key], locale)}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      {totals.cardsDue >= 1 ? (
        <p className="mt-2 text-[11.5px] text-muted-foreground">{t("cards", { amount: whole(totals.cardsDue, locale) })}</p>
      ) : null}

      {columns.length > 1 ? (
        <ExpandableChart
          className="mt-auto pt-5 max-sm:pt-9"
          title={t("label")}
          description={t("chartHint")}
          expanded={
            <>
              <StackedColumns data={columns} colors={colors} height={280} />
              <HistoryTable points={history} />
            </>
          }
        >
          <StackedColumns data={columns} colors={colors} height={190} />
        </ExpandableChart>
      ) : null}
    </CardShell>
  );
}

function HistoryTable({ points }: { points: NetWorthPoint[] }) {
  const t = useTranslations("savings.worth");
  const locale = useLocale() as Locale;
  return (
    <div className="mt-5 overflow-x-auto">
      <table className="w-full min-w-[26rem] text-[13px] tabular-nums">
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            <th className="py-2 text-start font-medium">{t("date")}</th>
            {PARTS.map((p) => (
              <th key={p.key} className="py-2 text-end font-medium">
                {t(p.key)}
              </th>
            ))}
            <th className="py-2 text-end font-medium">{t("total")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {[...points].reverse().map((p) => (
            <tr key={p.day}>
              <td className="py-1.5">{dayText(p.day, locale)}</td>
              {PARTS.map((part) => (
                <td key={part.key} className="py-1.5 text-end">
                  <bdi dir="ltr">{whole(p[part.key], locale)}</bdi>
                </td>
              ))}
              <td className="py-1.5 text-end font-semibold">
                <bdi dir="ltr">{whole(totalOf(p), locale)}</bdi>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What went into savings and investments this month, against the months before. */
export function SavedCard({ data }: { data: AssetsPayload }) {
  const t = useTranslations("savings.saved");
  const locale = useLocale() as Locale;
  const { months, average, rate } = data.saved;
  const now = months[months.length - 1];
  const outside = now.amount - now.fromAccounts;
  const first = months.findIndex((m) => m.amount !== 0);
  // Empty months before the first deposit say nothing, but a chart of one bar looks broken.
  const shown = first < 0 ? [] : months.slice(Math.min(first, months.length - 6));

  const columns: Column[] = shown.map((m) => ({
    key: m.from,
    label: formatMonthName(m.from, locale, "short"),
    values: [m.amount],
    soft: !m.current,
    tip: <TipBody title={monthText(m.from, locale)} rows={[[t("net"), whole(m.amount, locale)]]} />,
    description: `${monthText(m.from, locale)}: ${whole(m.amount, locale)}`,
  }));

  return (
    <CardShell label={t("label")} help="savedMonth">
      <div className={cn("font-serif text-[2.25rem] leading-none tabular-nums", now.amount < 0 && "text-status-over")}>
        <bdi dir="ltr">{whole(now.amount, locale)}</bdi>
      </div>
      <ul className="mt-2.5 space-y-1 text-[13px] text-muted-foreground">
        <li>
          {now.amount < 0
            ? t("negative")
            : rate !== null
              ? t("rate", { percent: Math.max(1, Math.round(rate * 100)) })
              : now.amount > 0
                ? t("noIncome")
                : t("nothing")}
        </li>
        {outside >= 1 && now.fromAccounts > 0 ? <li>{t("outside", { amount: whole(outside, locale) })}</li> : null}
        {average !== null ? <li>{t("average", { amount: whole(average, locale) })}</li> : null}
        {data.totals.gain !== null && Math.abs(data.totals.gain) >= 1 ? (
          <li>
            {t(data.totals.gain > 0 ? "gain" : "loss")}{" "}
            <bdi dir="ltr" className="font-medium text-foreground tabular-nums">
              {signed(data.totals.gain, locale)}
            </bdi>
          </li>
        ) : null}
      </ul>
      {columns.length > 0 ? (
        <div className="mt-auto pt-5">
          <StackedColumns data={columns} colors={["var(--money-savings)"]} height={190} />
        </div>
      ) : null}
    </CardShell>
  );
}
