"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { getBillDetail } from "@/lib/api";
import type { BillCard, BillCycle, BillCycleDetail } from "@/lib/bill-types";
import { accountTailText } from "@/lib/account-tail";
import { formatCurrency } from "@/lib/formatters";
import { translateCategoryName, translateProviderName } from "@/lib/i18n-data";
import { cn } from "@/lib/utils";
import { HelpTip } from "@/components/ui/help-tip";
import { AmountCover, COVERED_AMOUNT, type BreakdownSpec } from "@/components/breakdown/breakdown";
import { useSources } from "@/components/breakdown/sources";
import { Skeleton } from "@/components/ui/skeleton";
import { formatWhole } from "@/components/home/home-format";
import { StatusPill, useBillDay } from "./bill-status";

const SHOWN_CATEGORIES = 6;
const SHOWN_PURCHASES = 12;

export function useBillDetail(cycle: string | null) {
  return useQuery({
    queryKey: ["home", "bills", cycle],
    queryFn: () => getBillDetail(cycle as string),
    enabled: cycle !== null,
  });
}

/** One bill, opened: each card's part, what it was spent on, and every purchase on it. */
export function BillDetail({ cycle }: { cycle: BillCycle }) {
  const t = useTranslations("bills");
  const { data, isLoading } = useBillDetail(cycle.to);
  return (
    <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <div className="min-w-0 space-y-6">
        {cycle.cards.length > 0 ? (
          <section>
            <SectionTitle>
              {t("cards")}
              <HelpTip topic="billStatus" />
            </SectionTitle>
            <ul className="divide-y divide-border">
              {cycle.cards.map((c) => (
                <CardLine key={`${c.credentialId}-${c.accountNumber}-${c.immediate}`} card={c} />
              ))}
            </ul>
          </section>
        ) : null}
        <section>
          <SectionTitle>
            {t("byCategory")}
            <HelpTip topic="billCategories" />
          </SectionTitle>
          {isLoading ? <Skeleton className="h-40 w-full rounded-lg" /> : data ? <CategoryBars detail={data} cards={cycle.cards} /> : null}
        </section>
      </div>
      <section className="min-w-0">
        <SectionTitle>{t("purchases")}</SectionTitle>
        {isLoading ? (
          <Skeleton className="h-64 w-full rounded-lg" />
        ) : data ? (
          <Purchases key={data.to} detail={data} cards={cycle.cards} />
        ) : (
          <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
        )}
      </section>
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h4 className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold">{children}</h4>;
}

export function useCardName() {
  const tBanks = useTranslations("banks");
  return (c: { label: string | null; provider: string }) => c.label || translateProviderName(c.provider, c.provider, tBanks);
}

function CardLine({ card }: { card: BillCard }) {
  const t = useTranslations("bills");
  const locale = useLocale() as Locale;
  const nameOf = useCardName();
  const day = useBillDay();
  const exact = (n: number) => formatCurrency(Math.abs(n), "ILS", locale);
  const sources = useSources();
  const ofCard = (): BreakdownSpec => ({
    title: sources.t("cardBill", { card: `${nameOf(card)} \u2066${accountTailText(card.accountNumber)}\u2069` }),
    amount: card.total,
    rows: { of: "statement", credentialId: card.credentialId, accountNumber: card.accountNumber, date: card.date, immediate: card.immediate },
  });
  const gap = card.debit ? card.debit.amount - card.total : 0;
  return (
    <li className="group/amount relative -mx-2 flex items-start gap-3 rounded-md px-2 py-2.5 text-[13px] transition-colors hover:bg-muted/50">
      <AmountCover of={ofCard} label={nameOf(card)} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium">
            <bdi>{nameOf(card)}</bdi>{" "}
            <bdi dir="ltr" className="font-normal text-muted-foreground tabular-nums">
              {accountTailText(card.accountNumber)}
            </bdi>
          </span>
          {card.immediate ? null : <StatusPill status={card.status} />}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground text-pretty">
          {card.immediate
            ? t("immediate", { count: card.count })
            : card.status === "different" && card.debit
              ? t(gap > 0 ? "bankTookMore" : "bankTookLess", { amount: exact(card.debit.amount), gap: exact(gap) })
              : card.status === "upcoming"
                ? t("leavesOn", { date: day(card.date), count: card.count })
                : card.status === "paid" && card.debit
                  ? t("leftOn", { date: day(card.debit.date), count: card.count })
                  : card.status === "waiting"
                    ? t("waitingFor", { date: day(card.date) })
                    : t("notSeen", { count: card.count })}
        </p>
      </div>
      <Amount value={card.total} locale={locale} className={cn("font-medium", COVERED_AMOUNT)} />
    </li>
  );
}

export function Amount({ value, locale, className }: { value: number; locale: Locale; className?: string }) {
  return (
    <span className={cn("shrink-0 tabular-nums", className)}>
      <bdi dir="ltr">
        {value < 0 ? "+" : ""}
        {formatCurrency(Math.abs(value), "ILS", locale)}
      </bdi>
    </span>
  );
}

/** What the bill went on, largest first. The small ones fold into one line. */
export function CategoryBars({ detail, cards }: { detail: BillCycleDetail; cards: BillCard[] }) {
  const sources = useSources();
  const t = useTranslations("bills");
  const tHome = useTranslations("home");
  const tCat = useTranslations("categoriesSeeded");
  const locale = useLocale() as Locale;
  const rows = detail.categories;
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{t("empty")}</p>;
  // One leftover category takes the same line as "1 more category" would.
  const cut = rows.length > SHOWN_CATEGORIES + 1 ? SHOWN_CATEGORIES : rows.length;
  const rest = rows.slice(cut);
  const max = Math.max(...rows.map((r) => r.total), 1);
  const nameOf = (c: (typeof rows)[number]) => (c.name ? translateCategoryName(c.name, tCat) : tHome("uncategorized"));
  const ofCategory = (c: (typeof rows)[number]) => (): BreakdownSpec => ({
    title: nameOf(c),
    amount: c.total,
    rows: detail.purchases
      .filter((p) => p.categoryId === c.categoryId)
      .map((p) => {
        const card = cards.find((x) => x.credentialId === p.credentialId);
        return {
          ...p,
          accountLabel: card?.label ?? null,
          provider: card?.provider ?? "",
          pending: p.status === "pending",
          spreadMonths: null,
        };
      }),
  });
  const restTotal = rest.reduce((s, c) => s + c.total, 0);
  const ofRest = (): BreakdownSpec => ({
    title: sources.t("moreCategories"),
    amount: restTotal,
    lines: rest.map((c) => ({
      key: String(c.categoryId),
      label: nameOf(c),
      swatch: c.color ?? "var(--muted-foreground)",
      amount: c.total,
      open: ofCategory(c),
    })),
  });
  const line = (key: string, name: string, total: number, color: string, of: () => BreakdownSpec) => (
    <li
      key={key}
      className="group/amount relative -mx-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-[13px] transition-colors hover:bg-muted/50"
    >
      <AmountCover of={of} label={name} />
      <span className="truncate">{name}</span>
      <span className="font-medium tabular-nums">
        <bdi dir="ltr" className={COVERED_AMOUNT}>
          {total < 0 ? "+" : ""}
          {formatWhole(total, locale)}
        </bdi>
      </span>
      <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        <i
          className="block h-full rounded-full"
          style={{ width: `${Math.min(100, Math.max(total > 0 ? 2 : 0, (total / max) * 100))}%`, backgroundColor: color }}
        />
      </span>
    </li>
  );
  return (
    <ul>
      {rows
        .slice(0, cut)
        .map((c) =>
          line(
            String(c.categoryId),
            nameOf(c),
            c.total,
            c.color ?? "var(--muted-foreground)",
            ofCategory(c)
          )
        )}
      {rest.length > 0
        ? line("rest", t("moreCategories", { count: rest.length }), restTotal, "var(--muted-foreground)", ofRest)
        : null}
    </ul>
  );
}

function Purchases({ detail, cards }: { detail: BillCycleDetail; cards: BillCard[] }) {
  const t = useTranslations("bills");
  const tHome = useTranslations("home");
  const tTx = useTranslations("transactions");
  const tCat = useTranslations("categoriesSeeded");
  const locale = useLocale() as Locale;
  const day = useBillDay();
  const [all, setAll] = useState(false);
  const several = new Set(cards.map((c) => c.accountNumber)).size > 1;
  const rows = all ? detail.purchases : detail.purchases.slice(0, SHOWN_PURCHASES);
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{t("empty")}</p>;
  return (
    <>
      <ul className="divide-y divide-border">
        {rows.map((p) => (
          <li key={p.id} className="flex items-center gap-3 py-2 text-[13px]">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: p.categoryColor ?? "var(--muted-foreground)" }}
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">
                <bdi>{p.description}</bdi>
              </div>
              <div className="truncate text-[11.5px] text-muted-foreground">
                {[
                  t("boughtOn", { date: day(p.day, "short") }),
                  p.installmentNumber && p.installmentTotal
                    ? tTx("rowInstallment", { n: p.installmentNumber, total: p.installmentTotal })
                    : null,
                  p.status === "pending" ? t("pending") : null,
                  p.categoryName ? translateCategoryName(p.categoryName, tCat) : tHome("uncategorized"),
                  several ? accountTailText(p.accountNumber) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            </div>
            <Amount value={p.amount} locale={locale} className={cn("font-medium", p.amount < 0 && "text-primary")} />
          </li>
        ))}
      </ul>
      {detail.purchases.length > SHOWN_PURCHASES ? (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mt-2 rounded-sm text-[13px] font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {all ? t("showLess") : t("showAll", { count: detail.purchases.length })}
        </button>
      ) : null}
    </>
  );
}
