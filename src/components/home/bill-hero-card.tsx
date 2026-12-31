"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ChevronRight, CreditCard } from "lucide-react";
import type { Locale } from "@/i18n/routing";
import { getCash } from "@/lib/api";
import type { CashCycle, CashStatus } from "@/lib/cash-types";
import { cn } from "@/lib/utils";
import { AmountButton, AmountCover, COVERED_AMOUNT, type BreakdownSource } from "@/components/breakdown/breakdown";
import { useSources } from "@/components/breakdown/sources";
import { HelpTip, type HelpTopic } from "@/components/ui/help-tip";
import { useBillDay } from "@/components/bills/bill-status";
import { CardShell, CardSkeleton } from "./card-shell";
import { formatWhole } from "./home-format";
import { BalanceNotes, BalanceSetup } from "./left-card";

const minus = (n: number) => (n < 0 ? "−" : "");

/**
 * The home screen's headline when months close on the card bill: what will be
 * left after it, the bill itself, and how the one comes out of the other.
 */
export function BillHeroCard() {
  const t = useTranslations("home.bill");
  const { data, isLoading } = useQuery({ queryKey: ["home", "cash"], queryFn: () => getCash() });
  if (isLoading) return <CardSkeleton label={t("label")} height={300} />;
  if (!data?.cycle) return null;
  if (!data.cycle.hasBalance) {
    return (
      <>
        <CardShell label={t("label")}>
          <BillTile cycle={data.cycle} />
        </CardShell>
        <BalanceSetup data={data} />
      </>
    );
  }
  return <Hero data={data} cycle={data.cycle} />;
}

function Hero({ data, cycle }: { data: CashStatus; cycle: CashCycle }) {
  const t = useTranslations("home.bill");
  const locale = useLocale() as Locale;
  const day = useBillDay();
  const money = (n: number) => `${minus(n)}${formatWhole(n, locale)}`;
  // Under ₪50 apart, two headline numbers say the same thing.
  const usual = cycle.morePurchases !== null && Math.abs(cycle.left - cycle.usualLeft) >= 50;
  const salary = data.events.find((e) => e.kind === "income" && e.amount >= (data.nextIncome?.amount ?? 0));
  const both = (done: number, due: number, doneKey: "arrived" | "alreadyOut", dueKey: "stillIn" | "stillOut") =>
    [done >= 1 ? t(doneKey, { amount: money(done) }) : null, due >= 1 ? t(dueKey, { amount: money(due) }) : null]
      .filter(Boolean)
      .join(" · ");

  const bills = cycle.cardsPaid + cycle.cardsDue;
  const from = useSources().cash(data).cycle(cycle);
  const rows: { key: string; help: HelpTopic; label: string; amount: number; note?: ReactNode; first?: boolean; of: BreakdownSource }[] = [
    {
      key: "carried",
      help: "cycleCarried",
      label: t("carried"),
      amount: cycle.carriedIn,
      of: from.carried,
      first: true,
      note: cycle.lateBill >= 1 ? t("lateBill", { amount: money(cycle.lateBill) }) : undefined,
    },
    {
      key: "income",
      help: "cycleIncome",
      label: t("income"),
      amount: cycle.income + cycle.incomeDue,
      of: from.income,
      note: salary
        ? t(salary.date < data.today ? "salaryLate" : "salaryDue", { date: day(salary.date), amount: money(salary.amount) })
        : data.nextIncome
          ? t("nextSalary", { date: day(data.nextIncome.date) })
          : t("noSalary"),
    },
    {
      key: "direct",
      help: "cycleDirect",
      label: t("direct"),
      amount: -(cycle.spent + cycle.spentDue),
      of: from.direct,
      note: both(cycle.spent, cycle.spentDue, "alreadyOut", "stillOut"),
    },
    ...(Math.abs(cycle.saved + cycle.savedDue) >= 1
      ? [
          {
            key: "saved",
            help: "cycleSaved" as const,
            label: t("saved"),
            amount: -(cycle.saved + cycle.savedDue),
            of: from.saved,
            note: both(cycle.saved, cycle.savedDue, "alreadyOut", "stillOut"),
          },
        ]
      : []),
    {
      key: "cards",
      help: "cycleCards",
      label: t("cards"),
      amount: -bills,
      of: from.cards,
      note: both(cycle.cardsPaid, cycle.cardsDue, "alreadyOut", "stillOut"),
    },
    ...(Math.abs(cycle.other) >= 1
      ? [{ key: "other", help: "cycleOther" as const, label: t("other"), amount: cycle.other, of: from.other }]
      : []),
  ];

  return (
    <CardShell label={t("label")}>
      <div className="grid gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="flex min-w-0 flex-col">
          <p className="flex items-center gap-1.5 text-[14px] text-muted-foreground">
            {t("leftAfter", { date: day(cycle.to) })}
            <HelpTip topic="cycleLeft" />
          </p>
          <div
            className={cn(
              "mt-2 font-serif text-[3rem] leading-none tracking-tight tabular-nums sm:text-[3.5rem]",
              cycle.left < 0 ? "text-status-over" : "text-primary"
            )}
          >
            <AmountButton of={from.total}>
              <bdi dir="ltr">{money(cycle.left)}</bdi>
            </AmountButton>
          </div>
          {usual ? (
            <p className="mt-3 flex items-center gap-1.5 text-[13px] text-muted-foreground tabular-nums">
              <span>
                {t.rich("usual", {
                  amount: money(cycle.usualLeft),
                  a: (chunks) => <AmountButton of={from.usual}>{chunks}</AmountButton>,
                })}
              </span>
              <HelpTip topic="cycleUsual" />
            </p>
          ) : null}
          <div className="mt-5 lg:mt-auto lg:pt-6">
            <BillTile cycle={cycle} />
          </div>
        </div>

        <dl className="min-w-0 text-[13.5px]">
          {rows.map((r) => (
            <div
              key={r.key}
              className="group/amount relative -mx-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-b border-border px-2 py-2.5 transition-colors hover:bg-muted/50"
            >
              <AmountCover of={r.of} label={r.label} />
              <dt className="flex min-w-0 items-center gap-1.5">
                <span>{r.label}</span>
                <HelpTip topic={r.help} className="z-10" />
              </dt>
              <dd className="text-end font-semibold tabular-nums">
                <bdi dir="ltr" className={COVERED_AMOUNT}>
                  {r.first ? minus(r.amount) : r.amount < 0 ? "− " : "+ "}
                  {formatWhole(r.amount, locale)}
                </bdi>
              </dd>
              {r.note ? <dd className="col-span-2 mt-0.5 text-xs text-muted-foreground tabular-nums">{r.note}</dd> : null}
            </div>
          ))}
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 pt-3 font-semibold">
            <dt>{t("equals")}</dt>
            <dd className="text-end tabular-nums">
              <AmountButton of={from.total}>
                <bdi dir="ltr">{money(cycle.left)}</bdi>
              </AmountButton>
            </dd>
          </div>
        </dl>
      </div>
      <BalanceNotes data={data} cardsDue={0} asBank={false} />
    </CardShell>
  );
}

/** The bill filling up now. Opens it. */
function BillTile({ cycle }: { cycle: CashCycle }) {
  const t = useTranslations("home.bill");
  const locale = useLocale() as Locale;
  const day = useBillDay();
  const more = cycle.moreInstallments + (cycle.morePurchases ?? 0);
  return (
    <div className="relative flex items-center gap-3 rounded-xl bg-muted/60 px-4 py-3 transition-colors hover:bg-muted">
      {/* The whole tile is the link; the question mark sits above it. */}
      <Link
        href={`/bills?cycle=${cycle.to}`}
        aria-label={t("openBill", { date: day(cycle.to) })}
        className="absolute inset-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <CreditCard className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
          {t("billOn", { date: day(cycle.to) })}
          <HelpTip topic="cycleBill" className="z-10" />
        </span>
        <span className="mt-1 block text-lg font-semibold leading-none tabular-nums">
          <bdi dir="ltr">{formatWhole(cycle.cardsDue, locale)}</bdi>{" "}
          <span className="text-xs font-normal text-muted-foreground">
            {more >= 50 ? t("soFarOf", { amount: formatWhole(cycle.cardsDue + more, locale) }) : t("soFar")}
          </span>
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden />
    </div>
  );
}
