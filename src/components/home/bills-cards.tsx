"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { CreditCard, X } from "lucide-react";
import type { Locale } from "@/i18n/routing";
import { getBills, getSettings, updateSettings } from "@/lib/api";
import type { BillCycle } from "@/lib/bill-types";
import { useStored, writeStored } from "@/lib/stored";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useAccess } from "@/components/access-provider";
import { Button } from "@/components/ui/button";
import { ChartTooltip, TipBody, useChartTip } from "@/components/charts/chart-kit";
import { CategoryBars, useBillDetail } from "@/components/bills/bill-detail";
import { overallStatus, useBillDay } from "@/components/bills/bill-status";
import { CardAction, CardError, CardShell, CardSkeleton } from "./card-shell";
import { formatK, formatWhole } from "./home-format";

const useBills = () => useQuery({ queryKey: ["home", "bills"], queryFn: getBills });

/** What the bill filling up now is made of. */
export function BillContentsCard() {
  const t = useTranslations("home.bill");
  const { data: bills } = useBills();
  const current = bills?.cycles.find((c) => c.state === "current") ?? null;
  const { data, isLoading, isError } = useBillDetail(current?.to ?? null);
  if (isError) return <CardError label={t("contents")} />;
  if (!current || isLoading || !data) return <CardSkeleton label={t("contents")} height={260} />;
  return (
    <CardShell
      label={t("contents")}
      help="billCategories"
      action={<CardAction href={`/bills?cycle=${current.to}`}>{t("allPurchases")}</CardAction>}
    >
      <CategoryBars detail={data} cards={current.cards} />
    </CardShell>
  );
}

const PAST_SHOWN = 5;
const FUTURE_SHOWN = 2;
const CHART_HEIGHT = 132;

/** The last bills, the one filling up now and what's already set for the next ones. */
export function BillsStripCard() {
  const t = useTranslations("home.bill");
  const { data, isLoading, isError } = useBills();
  if (isError) return <CardError label={t("mine")} />;
  if (isLoading || !data) return <CardSkeleton label={t("mine")} height={220} />;
  const of = (state: BillCycle["state"]) => data.cycles.filter((c) => c.state === state);
  const shown = [...of("past").slice(-PAST_SHOWN), ...of("current"), ...of("future").slice(0, FUTURE_SHOWN)];
  return (
    <CardShell label={t("mine")} help="bills" action={<CardAction href="/bills">{t("allBills")}</CardAction>}>
      <Columns cycles={shown} />
    </CardShell>
  );
}

function Columns({ cycles }: { cycles: BillCycle[] }) {
  const t = useTranslations("home.bill");
  const tBills = useTranslations("bills");
  const locale = useLocale() as Locale;
  const day = useBillDay();
  const { containerRef, tip, show, hide } = useChartTip<HTMLDivElement>();
  const sumOf = (c: BillCycle) => Math.max(0, c.total) + c.installments;
  const max = Math.max(1, ...cycles.map(sumOf));
  return (
    <div ref={containerRef} className="relative mt-auto" onMouseLeave={hide}>
      <ul className="grid auto-cols-fr grid-flow-col gap-1.5 sm:gap-2.5">
        {cycles.map((c) => {
          const status = overallStatus(c.cards);
          const body = (
            <TipBody
              title={tBills("billOf", { date: day(c.to) })}
              rows={[
                [c.state === "past" ? t("tipTotal") : t("tipSoFar"), formatWhole(c.total, locale)],
                ...(c.installments > 0
                  ? [[t("tipInstallments"), formatWhole(c.installments, locale)] as [string, string]]
                  : []),
                ...(status ? [[t("tipStatus"), tBills(`status.${status}`)] as [string, string]] : []),
              ]}
            />
          );
          return (
            <li key={c.to} className="min-w-0">
              <Link
                href={`/bills?cycle=${c.to}`}
                aria-label={`${tBills("billOf", { date: day(c.to) })}: ${formatWhole(sumOf(c), locale)}`}
                onMouseEnter={(e) => show(e.currentTarget, body)}
                onFocus={(e) => show(e.currentTarget, body)}
                onBlur={hide}
                className="group flex flex-col items-center rounded-lg pb-1 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex w-full flex-col items-center justify-end" style={{ height: CHART_HEIGHT }}>
                  <span
                    className={cn(
                      "mb-1 text-[11px] tabular-nums",
                      c.state === "current" ? "font-semibold text-foreground" : "text-muted-foreground"
                    )}
                  >
                    <bdi dir="ltr">{formatK(sumOf(c))}</bdi>
                  </span>
                  {c.installments > 0 ? (
                    <i
                      className={cn("block w-6 max-w-[70%] rounded-t bg-primary/35", c.total <= 0 ? "" : "mb-0.5 rounded-b-none")}
                      style={{ height: Math.max(2, (c.installments / max) * (CHART_HEIGHT - 24)) }}
                      aria-hidden
                    />
                  ) : null}
                  {c.total > 0 ? (
                    <i
                      className={cn(
                        "block w-6 max-w-[70%]",
                        c.installments > 0 ? "" : "rounded-t",
                        c.state === "past" ? "bg-foreground/30 group-hover:bg-foreground/45" : "bg-primary"
                      )}
                      style={{ height: Math.max(2, (c.total / max) * (CHART_HEIGHT - 24)) }}
                      aria-hidden
                    />
                  ) : null}
                </span>
                <span
                  className={cn(
                    "mt-1.5 w-full truncate border-t border-border pt-1.5 text-center text-[11px] tabular-nums",
                    c.state === "current" ? "font-semibold text-foreground" : "text-muted-foreground"
                  )}
                >
                  <span className="sm:hidden">
                    <bdi>{day(c.to, "numeric")}</bdi>
                  </span>
                  <span className="max-sm:hidden">{day(c.to, "short")}</span>
                </span>
                {status === "different" || status === "waiting" ? (
                  <span
                    className={cn("mt-1 size-1.5 rounded-full", status === "different" ? "bg-status-heads-up" : "bg-muted-foreground")}
                    aria-hidden
                  />
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
      <ChartTooltip tip={tip} />
    </div>
  );
}

const OFFER_KEY = "spent.home.billingOffer";
const parseSeen = (raw: string) => raw === "no";

/** Offers months that close on the card bill, once, to someone whose cards are charged monthly. */
export function BillingOffer({ className }: { className?: string }) {
  const t = useTranslations("home.bill.offer");
  const queryClient = useQueryClient();
  const { readOnly } = useAccess();
  const { data: settings } = useQuery({ queryKey: ["settings"], queryFn: getSettings, staleTime: 60_000 });
  const dismissed = useStored<boolean>(OFFER_KEY, parseSeen, false);
  const turnOn = useMutation({
    mutationFn: () => updateSettings({ budgetPeriod: "billing" }),
    onSuccess: () => {
      queryClient.invalidateQueries();
      toast.success(t("done"));
    },
    onError: () => toast.error(t("failed")),
  });
  if (readOnly || dismissed || !settings || settings.budgetPeriod === "billing" || settings.billingDay === null) return null;
  return (
    <div className={cn("flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4 sm:flex-row sm:items-center", className)}>
      <CreditCard className="hidden size-5 shrink-0 text-primary sm:block" aria-hidden />
      <div className="min-w-0 flex-1">
        <h2 className="text-[14px] font-semibold">{t("title")}</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground text-pretty">{t("body", { day: settings.billingDay })}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button size="sm" onClick={() => turnOn.mutate()} disabled={turnOn.isPending}>
          {t("accept")}
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label={t("dismiss")} title={t("dismiss")} onClick={() => writeStored(OFFER_KEY, "no")}>
          <X className="size-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
