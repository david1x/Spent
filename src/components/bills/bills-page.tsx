"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, CreditCard } from "lucide-react";
import type { Locale } from "@/i18n/routing";
import { getBills } from "@/lib/api";
import type { BillCycle } from "@/lib/bill-types";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/app-shell";
import { SyncControl } from "@/components/layout/sync-control";
import { useAmountsHidden } from "@/components/layout/amounts-toggle";
import { HelpTip } from "@/components/ui/help-tip";
import type { HelpTopic } from "@/components/ui/help-tip";
import { Skeleton } from "@/components/ui/skeleton";
import { formatWhole } from "@/components/home/home-format";
import { BillDetail, useCardName } from "./bill-detail";
import { StatusPill, overallStatus, useBillDay } from "./bill-status";

/** The credit card bills: the one filling up now, what's already set for the next ones, and the past year. */
export function BillsPage({ initial }: { initial: string | null }) {
  useAmountsHidden();
  const t = useTranslations("bills");
  const { data, isLoading, isError } = useQuery({ queryKey: ["home", "bills"], queryFn: getBills });
  const current = data?.cycles.find((c) => c.state === "current");
  const [picked, setPicked] = useState<string | null | undefined>(initial ?? undefined);
  // The bill filling up now starts open, until something is opened or closed by hand.
  const open = picked === undefined ? (current?.to ?? null) : picked;
  const toggle = (to: string) => setPicked(open === to ? null : to);
  const max = Math.max(1, ...(data?.cycles ?? []).map((c) => c.total + c.installments));
  const group = (state: BillCycle["state"], help: HelpTopic, list: BillCycle[]) =>
    list.length === 0 ? null : (
      <section key={state}>
        <h2 className="mb-2.5 flex items-center gap-1.5 text-sm font-semibold">
          {t(`group.${state}`)}
          <HelpTip topic={help} />
        </h2>
        <ul className="overflow-hidden rounded-xl border border-border bg-card shadow-(--card-shadow)">
          {list.map((c) => (
            <BillRow key={c.to} cycle={c} max={max} open={open === c.to} onToggle={() => toggle(c.to)} />
          ))}
        </ul>
      </section>
    );

  return (
    <>
      <PageHeader title={t("pageTitle")} actions={<SyncControl />} />
      <div className="mx-auto max-w-5xl space-y-7 p-4 md:p-6 lg:p-8">
        {isLoading ? (
          <Skeleton className="h-96 w-full rounded-xl" />
        ) : isError || !data ? (
          <p className="py-16 text-center text-sm text-muted-foreground">{t("loadFailed")}</p>
        ) : data.billingDay === null ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card px-6 py-16 text-center">
            <CreditCard className="size-7 text-muted-foreground" aria-hidden />
            <p className="max-w-sm text-sm text-muted-foreground text-pretty">{t("noBills")}</p>
          </div>
        ) : (
          <>
            {group("current", "billCurrent", current ? [current] : [])}
            {group("future", "billFuture", data.cycles.filter((c) => c.state === "future"))}
            {group("past", "billPast", data.cycles.filter((c) => c.state === "past").reverse())}
          </>
        )}
      </div>
    </>
  );
}

function BillRow({ cycle, max, open, onToggle }: { cycle: BillCycle; max: number; open: boolean; onToggle: () => void }) {
  const t = useTranslations("bills");
  const locale = useLocale() as Locale;
  const day = useBillDay();
  const nameOf = useCardName();
  const status = overallStatus(cycle.cards);
  const sum = cycle.total + cycle.installments;
  const names = [...new Set(cycle.cards.map(nameOf))].join(" · ");
  const id = `bill-${cycle.to}`;
  // A bill with nothing but installments ahead has no purchases to open.
  const canOpen = cycle.count > 0;
  return (
    <li id={id} className="border-b border-border last:border-b-0">
      <button
        type="button"
        onClick={onToggle}
        disabled={!canOpen}
        aria-expanded={canOpen ? open : undefined}
        aria-controls={canOpen ? `${id}-detail` : undefined}
        className={cn(
          "grid w-full grid-cols-[minmax(0,1fr)_auto_1.25rem] items-center gap-x-3 gap-y-2 px-4 py-3.5 text-start outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:px-5",
          canOpen && "hover:bg-muted/50"
        )}
      >
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="text-[15px] font-semibold">{t("billOf", { date: day(cycle.to) })}</span>
            {status && cycle.state !== "future" ? <StatusPill status={status} /> : null}
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
            {names ? (
              <>
                <bdi>{names}</bdi>
                {" · "}
              </>
            ) : null}
            {[
              cycle.count > 0 ? t("purchaseCount", { count: cycle.count }) : null,
              cycle.installments > 0 ? t("installmentsAhead", { amount: formatWhole(cycle.installments, locale) }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        <span className="font-serif text-xl leading-none tabular-nums">
          <bdi dir="ltr">
            {sum < 0 ? "+" : ""}
            {formatWhole(sum, locale)}
          </bdi>
        </span>
        <ChevronDown
          className={cn("size-4 text-muted-foreground transition-transform", open && canOpen && "rotate-180", !canOpen && "invisible")}
          aria-hidden
        />
        <span className="col-span-3 flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <i
            className={cn("block h-full", cycle.state === "past" ? "bg-foreground/35" : "bg-primary")}
            style={{ width: `${Math.max(0, (cycle.total / max) * 100)}%` }}
          />
          <i className="block h-full bg-primary/35" style={{ width: `${(cycle.installments / max) * 100}%` }} />
        </span>
      </button>
      {open && canOpen ? (
        <div id={`${id}-detail`} className="border-t border-border bg-muted/20 px-4 py-5 md:px-5">
          <BillDetail cycle={cycle} />
        </div>
      ) : null}
    </li>
  );
}
