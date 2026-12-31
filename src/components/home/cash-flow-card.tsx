"use client";

import type { MouseEvent, ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChartTooltip, TipBody, useChartTip } from "@/components/charts/chart-kit";
import { ArrowLeftRight } from "lucide-react";
import type { Locale } from "@/i18n/routing";
import type { HomeCashFlow } from "@/lib/types";
import { CardShell } from "./card-shell";
import { formatWhole } from "./home-format";
import { cn } from "@/lib/utils";
import { HelpTip } from "@/components/ui/help-tip";
import { AmountButton, COVERED_AMOUNT, useBreakdown, type BreakdownSpec } from "@/components/breakdown/breakdown";
import { useSources } from "@/components/breakdown/sources";

interface Props {
  data: HomeCashFlow;
}

export function CashFlowCard({ data }: Props) {
  const t = useTranslations("home");
  const tc = useTranslations("charts");
  const locale = useLocale() as Locale;
  const { containerRef, tip, show, hide } = useChartTip<HTMLDivElement>();
  const sources = useSources();
  const period = { from: data.from, to: data.to };
  const open = useBreakdown();
  // Money back from savings is its own line, not part of the bar.
  const saved = Math.abs(data.saved) >= 1 ? data.saved : 0;
  const flow = data.income + data.expenses + Math.max(0, saved);
  const pct = (n: number) => (flow > 0 ? `${Math.round((n / flow) * 100)}%` : "0%");
  const { income, expenses, net } = data;
  // Saving more than was left over isn't overspending.
  const overspent = expenses > income;
  const hasFlow = income > 0 || expenses > 0 || saved > 0;
  const savedLabel = t(data.saved < 0 ? "cashFlowUnsaved" : "cashFlowSaved");
  const ofIncome = () => sources.income(period, income);
  const ofSpent = () => sources.spending(period, expenses);
  const ofSaved = () => sources.saved(period, data.saved, savedLabel);
  const ofNet = (): BreakdownSpec => ({
    title: t("leftThisMonth"),
    amount: net,
    help: "cashFlowLeft",
    sum: true,
    lines: [
      { key: "income", label: t("cashFlowIn"), amount: income, open: ofIncome },
      { key: "spent", label: t("cashFlowSpent"), amount: -expenses, open: ofSpent },
      ...(saved !== 0 ? [{ key: "saved", label: savedLabel, amount: -saved, open: ofSaved }] : []),
      sources.totalLine(net),
    ],
  });
  const ofNotCounted = (): BreakdownSpec => ({
    title: t("notCounted"),
    amount: data.notCounted,
    help: "notCounted",
    rows: { of: "notCounted", ...period },
  });
  // The three parts of the bar: a tooltip on hover, the breakdown on click.
  const segment = (of: () => BreakdownSpec, label: string, amount: number, sign: string, look: string) => (
    <button
      type="button"
      aria-label={`${label}: ${formatWhole(amount, locale)}`}
      className={cn("block cursor-pointer outline-none transition-[filter] focus-visible:ring-2 focus-visible:ring-ring", look)}
      style={{ flexGrow: amount }}
      onClick={() => open(of)}
      onMouseEnter={(e: MouseEvent<HTMLElement>) =>
        show(e.currentTarget, <TipBody title={label} rows={[[tc("amount"), `${sign}${formatWhole(amount, locale)}`], [tc("share"), pct(amount)]]} />)
      }
    />
  );
  const row = "group/amount -mx-2 w-[calc(100%+1rem)] cursor-pointer rounded-md px-2 py-0.5 text-start outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <CardShell label={t("moneyInAndOut")} help="cashFlow">
      <div className="flex flex-1 flex-col gap-3">
        {hasFlow && (
          <div ref={containerRef} className="relative mt-1 mb-0.5" onMouseLeave={hide}>
            <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
              {income > 0 ? segment(ofIncome, t("cashFlowIn"), income, "+", "bg-status-on-track hover:brightness-110") : null}
              {expenses > 0 ? segment(ofSpent, t("cashFlowSpent"), expenses, "", "bg-foreground/70 hover:brightness-125") : null}
              {saved > 0 ? segment(ofSaved, savedLabel, saved, "", "bg-money-savings hover:brightness-110") : null}
            </div>
            <ChartTooltip tip={tip} />
          </div>
        )}

        <button type="button" className={row} title={sources.t("show")} aria-haspopup="dialog" onClick={() => open(ofIncome)}>
          <Row label={t("cashFlowIn")}>
            <span className="text-primary">+{formatWhole(income, locale)}</span>
          </Row>
        </button>
        <button type="button" className={row} title={sources.t("show")} aria-haspopup="dialog" onClick={() => open(ofSpent)}>
          <Row label={t("cashFlowSpent")}>
            {/* Early in a month, a refund can be all there is. */}
            {expenses < 0 ? "+" : ""}
            {formatWhole(expenses, locale)}
          </Row>
        </button>
        {saved !== 0 ? (
          <button type="button" className={row} title={sources.t("show")} aria-haspopup="dialog" onClick={() => open(ofSaved)}>
            <Row label={savedLabel}>
              {saved < 0 ? "+" : ""}
              {formatWhole(saved, locale)}
            </Row>
          </button>
        ) : null}

        <div className="border-t border-border pt-3">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
            <span className="flex items-center gap-1.5 text-[13.5px]">
              {t("leftThisMonth")}
              <HelpTip topic="cashFlowLeft" />
            </span>
            <span className="font-serif text-[1.625rem] leading-none tabular-nums">
              <AmountButton of={ofNet}>
                <bdi dir="ltr">
                  {net < 0 ? "−" : ""}
                  {formatWhole(net, locale)}
                </bdi>
              </AmountButton>
            </span>
          </div>
          {overspent && (
            <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-1.5 shrink-0 rounded-full bg-status-over" aria-hidden />
              <span className="font-medium text-status-over">{t("overspentWord")}</span>
              <span>{t("overspentHint")}</span>
            </p>
          )}
          {!overspent && net < 0 ? <p className="mt-1.5 text-xs text-muted-foreground">{t("oversavedHint")}</p> : null}
        </div>

        {data.notCounted > 0 ? (
          <div className="mt-auto grid grid-cols-[auto_minmax(0,1fr)] gap-2.5 rounded-lg bg-muted px-3 py-2.5 text-[12.5px] text-muted-foreground">
            <ArrowLeftRight className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <p>
              <span className="font-medium text-foreground tabular-nums">
                <AmountButton of={ofNotCounted}>
                  {t("cashFlowNotCounted", {
                    amount: formatWhole(data.notCounted, locale),
                  })}
                </AmountButton>
                .
              </span>{" "}
              {t("cashFlowNotCountedHint")} <HelpTip topic="notCounted" className="align-[-3px]" />
            </p>
          </div>
        ) : null}
      </div>
    </CardShell>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2 text-[13.5px]">
      <span>{label}</span>
      <span className={cn("text-[15px] font-medium tabular-nums", COVERED_AMOUNT)}>{children}</span>
    </span>
  );
}
