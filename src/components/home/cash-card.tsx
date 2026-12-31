"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { ChevronRight, Pencil, PiggyBank } from "lucide-react";
import type { Locale } from "@/i18n/routing";
import { getCash } from "@/lib/api";
import type { AccountWithoutBalance, CashAccount, CashEvent } from "@/lib/cash-types";
import { accountTailText } from "@/lib/account-tail";
import { formatCurrency } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { HelpTip } from "@/components/ui/help-tip";
import { AmountButton, AmountCover, COVERED_AMOUNT, type BreakdownSource, type BreakdownSpec } from "@/components/breakdown/breakdown";
import { useSources } from "@/components/breakdown/sources";
import { useAccess } from "@/components/access-provider";
import { translateProviderName } from "@/lib/i18n-data";
import { CardShell, CardSkeleton } from "./card-shell";
import { bcpFor, formatWhole, parseLocalDate } from "./home-format";
import { SetBalanceDialog, type BalanceTarget } from "./set-balance-dialog";

const SHOWN_EVENTS = 6;
const SHOWN_ACCOUNTS = 4;

/** SQLite's datetime('now') is UTC without a zone marker. */
const sqliteDate = (value: string) => new Date(value.replace(" ", "T") + "Z");

/**
 * Money, not spending: the bank balance now, what reaches the bank before
 * the period ends (card statements, recurring bills, salary), and what's
 * left after it. Card purchases count in spending on the day they're made,
 * but leave the bank only on the card's billing day.
 */
export function CashCard() {
  const t = useTranslations("home.cash");
  const { data, isLoading } = useQuery({ queryKey: ["home", "cash"], queryFn: () => getCash() });

  const sources = useSources();

  if (isLoading) return <CardSkeleton label={t("label")} height={220} />;
  if (!data) return null;
  const cash = sources.cash(data);
  const hasBalance = data.accounts.length > 0;
  const showAccounts = data.hasBank || hasBalance;
  if (!showAccounts && data.events.length + data.later.length === 0) return null;

  return (
    <CardShell label={showAccounts ? t("labelAccounts") : t("labelCards")} help={showAccounts ? "accounts" : "bills"}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] lg:gap-8">
        {showAccounts ? (
          <Balance
            accounts={data.accounts}
            available={data.available}
            savings={data.savings}
            withoutBalance={data.withoutBalance}
            ofAvailable={cash.available}
            ofAccount={cash.account}
          />
        ) : null}
        <Timeline
          events={data.events}
          later={data.later}
          periodEnd={data.periodEnd}
          projected={hasBalance ? data.projected : null}
          projectedAfterLater={hasBalance ? data.projectedAfterLater : null}
          ofEvent={cash.event}
          ofTotal={hasBalance ? cash.projected : () => cash.events(sources.t("dueTitle", { date: sources.day(data.periodEnd) }), data.events)}
          ofLater={cash.projectedAfterLater}
          listOnly={data.cycle !== null}
          wide={!showAccounts}
        />
      </div>
    </CardShell>
  );
}

function Balance({
  accounts: all,
  available,
  savings,
  withoutBalance,
  ofAvailable,
  ofAccount,
}: {
  accounts: CashAccount[];
  available: number;
  savings: number;
  withoutBalance: AccountWithoutBalance[];
  ofAvailable: BreakdownSource;
  ofAccount: (a: CashAccount) => BreakdownSpec;
}) {
  const t = useTranslations("home.cash");
  const locale = useLocale() as Locale;
  const format = useFormatter();
  const [showAll, setShowAll] = useState(false);

  const tBanks = useTranslations("banks");
  const { readOnly } = useAccess();
  const [target, setTarget] = useState<BalanceTarget | null>(null);
  const nameOf = (a: { provider: string; label: string | null }) =>
    a.label?.trim() || translateProviderName(a.provider, a.provider, tBanks);
  // The server's clock can run a little ahead of this device's: never say "in 2 minutes".
  const when = (a: CashAccount) => {
    const now = new Date();
    const at = sqliteDate(a.updatedAt);
    return format.relativeTime(at > now ? now : at, now);
  };
  // Savings have a page of their own; here they're one line.
  const accounts = all.filter((a) => !a.savings);
  const shown = showAll ? accounts : accounts.slice(0, SHOWN_ACCOUNTS);
  return (
    <div className="min-w-0">
      {accounts.length > 0 ? (
        <div className="font-serif text-[2.25rem] leading-none tabular-nums">
          <AmountButton of={ofAvailable}>
            <bdi dir="ltr">
              {available < 0 ? "−" : ""}
              {formatWhole(available, locale)}
            </bdi>
          </AmountButton>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground text-pretty">{t("noBalance")}</p>
      )}
      {savings > 0 ? (
        <Link
          href="/savings"
          className="-mx-1.5 mt-2 inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <PiggyBank className="size-3.5 shrink-0" aria-hidden />
          {t("savingsLine", { amount: formatWhole(savings, locale) })}
          <ChevronRight className="size-3.5 shrink-0 rtl:rotate-180" aria-hidden />
        </Link>
      ) : null}
      <ul className="mt-4 divide-y divide-border border-t border-border text-[13px]">
        {shown.map((a) => (
          <li key={`${a.credentialId}-${a.accountNumber}`} className="flex items-center gap-2 py-2">
            <span className="min-w-0 flex-1 truncate">
              <bdi>{nameOf(a)}</bdi>
              {a.manual ? null : (
                <span className="ms-1.5 text-[11.5px] text-muted-foreground tabular-nums">
                  <bdi dir="ltr">{accountTailText(a.accountNumber)}</bdi>
                </span>
              )}
              {/* Each account says how old its number is; one date for all hid which was stale. */}
              <span className={cn("block truncate text-[11.5px]", a.stale ? "text-status-heads-up-ink" : "text-muted-foreground")}>
                {a.manual ? t("manualTag") : t(a.byUser ? "byUser" : "updatedWhen", { when: when(a) })}
              </span>
            </span>
            {a.manual || readOnly || a.currency !== "ILS" || !(a.byUser || a.stale) ? null : (
              <button
                type="button"
                title={t("changeBalance", { account: nameOf(a) })}
                aria-label={t("changeBalance", { account: nameOf(a) })}
                onClick={() =>
                  setTarget({ credentialId: a.credentialId, accountNumber: a.accountNumber, name: nameOf(a), balance: a.balance })
                }
                className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Pencil className="size-3.5" aria-hidden />
              </button>
            )}
            <span className="shrink-0 text-end tabular-nums">
              <AmountButton of={() => ofAccount(a)}>
                <bdi dir="ltr">
                  {a.balance < 0 ? "−" : ""}
                  {a.currency === "ILS" ? formatWhole(a.balance, locale) : formatCurrency(a.balance, a.currency, locale)}
                </bdi>
              </AmountButton>
              {a.currency !== "ILS" ? (
                <span className="block text-[11px] text-muted-foreground">
                  <bdi dir="ltr">≈ {formatWhole(a.balanceIls, locale)}</bdi>
                </span>
              ) : null}
            </span>
          </li>
        ))}
        {withoutBalance.map((a) => (
          <li key={`none-${a.credentialId}`} className="flex items-center gap-2 py-2">
            <span className="min-w-0 flex-1 truncate">
              <bdi>{nameOf(a)}</bdi>
              <span className="block text-[11.5px] text-muted-foreground">{t("noBalanceRow")}</span>
            </span>
            {readOnly ? null : (
              <button
                type="button"
                onClick={() => setTarget({ credentialId: a.credentialId, name: nameOf(a) })}
                className="shrink-0 rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t("setBalance")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <SetBalanceDialog target={target} onClose={() => setTarget(null)} />
      {accounts.length > SHOWN_ACCOUNTS ? (
        <button
          type="button"
          className="mt-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          onClick={() => setShowAll((v) => !v)}
        >
          {showAll ? t("showLess") : t("showAll", { count: accounts.length })}
        </button>
      ) : null}
    </div>
  );
}

function Timeline({
  events,
  later,
  periodEnd,
  projected,
  projectedAfterLater,
  ofEvent,
  ofTotal,
  ofLater,
  listOnly,
  wide,
}: {
  events: CashEvent[];
  later: CashEvent[];
  periodEnd: string;
  projected: number | null;
  projectedAfterLater: number | null;
  ofEvent: (e: CashEvent) => BreakdownSpec;
  ofTotal: BreakdownSource;
  ofLater: BreakdownSource;
  /** The headline card above already says what it all comes to. */
  listOnly: boolean;
  wide: boolean;
}) {
  const t = useTranslations("home.cash");
  const locale = useLocale() as Locale;
  const [showAll, setShowAll] = useState(false);
  const [showLater, setShowLater] = useState(false);
  const day = (iso: string) => parseLocalDate(iso).toLocaleDateString(bcpFor(locale), { day: "numeric", month: "short" });
  const shown = showAll ? events : events.slice(0, SHOWN_EVENTS);
  const due = events.reduce((s, e) => s + e.amount, 0);

  return (
    <div className={cn("min-w-0", wide && "lg:col-span-2")}>
      <h4 className="flex items-center gap-1.5 text-[12.5px] font-semibold">
        {t("untilEnd", { date: day(periodEnd) })}
        <HelpTip topic="upcoming" />
      </h4>
      {events.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{t("nothingDue")}</p>
      ) : (
        <ul className="mt-1.5 divide-y divide-border text-[13px]">
          {shown.map((e, i) => (
            <EventRow key={`${e.date}-${e.label}-${i}`} event={e} day={day(e.date)} of={() => ofEvent(e)} />
          ))}
        </ul>
      )}
      {events.length > SHOWN_EVENTS ? (
        <button
          type="button"
          className="mt-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          onClick={() => setShowAll((v) => !v)}
        >
          {showAll ? t("showLess") : t("showAll", { count: events.length })}
        </button>
      ) : null}

      {listOnly ? null : (
      <div className="mt-3 border-t border-border pt-3">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
          <span className="text-[13.5px]">
            {projected !== null ? t("expectedOn", { date: day(periodEnd) }) : t("dueBefore", { date: day(periodEnd) })}
          </span>
          <span className="font-serif text-[1.5rem] leading-none tabular-nums">
            <AmountButton of={ofTotal}>
              <bdi dir="ltr">
                {(projected ?? due) < 0 ? "−" : projected === null && due > 0 ? "+" : ""}
                {formatWhole(projected ?? due, locale)}
              </bdi>
            </AmountButton>
          </span>
        </div>
        {projected !== null && projected < 0 ? (
          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="size-1.5 shrink-0 rounded-full bg-status-over" aria-hidden />
            {t("belowZero")}
          </p>
        ) : null}
      </div>
      )}

      {later.length > 0 && !listOnly ? (
        <div className="mt-4">
          <h4 className="text-[12.5px] font-semibold">{t("earlyNext")}</h4>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("earlyNextHint")}</p>
          <ul className="mt-1.5 divide-y divide-border text-[13px]">
            {(showLater ? later : later.slice(0, SHOWN_EVENTS)).map((e, i) => (
              <EventRow key={`later-${e.date}-${e.label}-${i}`} event={e} day={day(e.date)} of={() => ofEvent(e)} />
            ))}
          </ul>
          {later.length > SHOWN_EVENTS ? (
            <button
              type="button"
              className="mt-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              onClick={() => setShowLater((v) => !v)}
            >
              {showLater ? t("showLess") : t("showAll", { count: later.length })}
            </button>
          ) : null}
          {projectedAfterLater !== null ? (
            <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2 text-[13px]">
              <span className="text-muted-foreground">{t("afterThem")}</span>
              <span className="font-medium tabular-nums">
                <AmountButton of={ofLater}>
                  <bdi dir="ltr">
                    {projectedAfterLater < 0 ? "−" : ""}
                    {formatWhole(projectedAfterLater, locale)}
                  </bdi>
                </AmountButton>
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function EventRow({ event, day, of }: { event: CashEvent; day: string; of: BreakdownSource }) {
  const t = useTranslations("home.cash");
  const locale = useLocale() as Locale;
  const tail = event.card ? accountTailText(event.card.accountNumber) : null;
  return (
    <li className="group/amount relative -mx-2 flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-muted/50">
      <AmountCover of={of} label={event.label} />
      <span className="w-12 shrink-0 text-[11.5px] leading-tight text-muted-foreground tabular-nums">
        {day}
        {event.late ? <span className="block text-[10px] font-medium text-status-over">{t("late")}</span> : null}
      </span>
      <span
        className={cn(
          "size-2 shrink-0 rounded-full",
          event.kind === "income" ? "bg-status-on-track" : event.kind === "card_bill" ? "bg-foreground/70" : event.kind === "saving" ? "bg-money-savings" : "bg-foreground/30"
        )}
        aria-hidden
      />
      <span className="min-w-0 flex-1 truncate">
        <bdi>{event.label}</bdi>
        {tail ? (
          <span className="ms-1.5 text-[11.5px] text-muted-foreground tabular-nums">
            <bdi dir="ltr">{tail}</bdi>
          </span>
        ) : null}
        {event.kind === "saving" ? <span className="ms-1.5 text-[11.5px] text-muted-foreground">{t("toSavings")}</span> : null}
        {event.card ? (
          <span className="ms-1.5 hidden text-[11.5px] text-muted-foreground sm:inline">
            {event.card.open ? t("cardSoFar", { count: event.card.count }) : t("cardCount", { count: event.card.count })}
          </span>
        ) : null}
      </span>
      <span className={cn("shrink-0 text-end font-medium tabular-nums", event.kind === "income" && "text-primary")}>
        <bdi dir="ltr" className={COVERED_AMOUNT}>
          {event.estimated ? "≈ " : ""}
          {event.amount < 0 ? "−" : "+"}
          {formatWhole(event.amount, locale)}
        </bdi>
      </span>
    </li>
  );
}
