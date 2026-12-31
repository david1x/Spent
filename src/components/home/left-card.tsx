"use client";

import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { CreditCard, Scale, TriangleAlert, Wallet } from "lucide-react";
import { toast } from "@/lib/toast";
import type { Locale } from "@/i18n/routing";
import { useAccess } from "@/components/access-provider";
import { ManualAccountDialog } from "@/components/manual/manual-account-dialog";
import { AmountButton, AmountCover, COVERED_AMOUNT, type BreakdownSource } from "@/components/breakdown/breakdown";
import { useSources } from "@/components/breakdown/sources";
import { Button } from "@/components/ui/button";
import { HelpTip, type HelpTopic } from "@/components/ui/help-tip";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getCash, updateSettings } from "@/lib/api";
import type { CashStatus } from "@/lib/cash-types";
import { translateProviderName } from "@/lib/i18n-data";
import { useStored, writeStored } from "@/lib/stored";
import { cn } from "@/lib/utils";
import { AlignBalancesDialog } from "./align-balances-dialog";
import { CardShell, CardSkeleton } from "./card-shell";
import { bcpFor, formatWhole, parseLocalDate } from "./home-format";
import { SetBalanceDialog, type BalanceTarget } from "./set-balance-dialog";

/** SQLite's datetime('now') is UTC without a zone marker. */
const sqliteDate = (value: string) => new Date(value.replace(" ", "T") + "Z");

/** Which number leads: what's left after open card bills, or what the bank's own app shows. */
type Shows = "left" | "bank";
const SHOWS_KEY = "spent.home.leftShows";
const parseShows = (raw: string): Shows => (raw === "bank" ? "bank" : "left");

/** With only a few days left, "so much a day" is a big number that means little. */
const MIN_DAYS_FOR_PACE = 4;

const minus = (n: number) => (n < 0 ? "−" : "");

/**
 * The one number to look at: what's really left, with last month's leftover
 * carried in, and how it adds up. Without any balance it offers to set one.
 */
export function LeftCard() {
  const t = useTranslations("home.left");
  const { data, isLoading } = useQuery({ queryKey: ["home", "cash"], queryFn: () => getCash() });
  if (isLoading) return <CardSkeleton label={t("label")} height={150} />;
  if (!data) return null;
  return data.left ? <Left data={data} left={data.left} /> : <BalanceSetup data={data} />;
}

function useAccountName() {
  const tBanks = useTranslations("banks");
  return (a: { provider: string; label: string | null }) =>
    a.label?.trim() || translateProviderName(a.provider, a.provider, tBanks);
}

function Left({ data, left }: { data: CashStatus; left: NonNullable<CashStatus["left"]> }) {
  const t = useTranslations("home.left");
  const locale = useLocale() as Locale;
  const queryClient = useQueryClient();
  const { readOnly } = useAccess();
  const toggle = useMutation({
    mutationFn: (carryOver: boolean) => updateSettings({ carryOver }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["home", "cash"] }),
    onError: () => toast.error(t("saveFailed")),
  });
  const on = toggle.isPending ? toggle.variables : left.carryOver;

  const days = Math.max(
    1,
    Math.round((parseLocalDate(data.periodEnd).getTime() - parseLocalDate(data.today).getTime()) / 86_400_000) + 1
  );
  // Rent and other bills still to come are spoken for, including those landing right after the period.
  const billsAhead = [...data.events, ...data.later].filter((e) => e.kind === "bill" || e.kind === "saving");
  const billsDue = -billsAhead.reduce((s, e) => s + e.amount, 0);
  const perDay = days >= MIN_DAYS_FOR_PACE ? (left.left - billsDue) / days : 0;
  const shows = useStored<Shows>(SHOWS_KEY, parseShows, "left");
  // The two only differ while card purchases wait to be charged.
  const canSwitch = left.carryOver && left.cardsDue >= 1;
  const asBank = canSwitch && shows === "bank";
  const main = asBank ? data.available : left.left;
  const end = parseLocalDate(data.periodEnd).toLocaleDateString(bcpFor(locale), { day: "numeric", month: "short" });
  const cash = useSources().cash(data);
  const from = cash.left(left);
  const steps: { key: string; help: HelpTopic; label: string; amount: number; first?: boolean; of: BreakdownSource }[] = [
    ...(left.carryOver ? [{ key: "carriedIn", help: "carriedIn" as const, label: t("carriedIn"), amount: left.carriedIn, first: true, of: from.carriedIn }] : []),
    { key: "income", help: "income", label: t("income"), amount: left.income, first: !left.carryOver, of: from.income },
    { key: "spent", help: "spent", label: t("spent"), amount: -left.spent, of: from.spent },
    ...(Math.abs(left.saved) >= 1
      ? [{ key: "saved", help: "saved" as const, label: t(left.saved > 0 ? "saved" : "unsaved"), amount: -left.saved, of: from.saved }]
      : []),
    ...(left.carryOver && Math.abs(left.other) >= 1
      ? [{ key: "other", help: "other" as const, label: t("other"), amount: left.other, of: from.other }]
      : []),
    ...(asBank ? [{ key: "cardsWaiting", help: "cardsWaiting" as const, label: t("cardsWaiting"), amount: left.cardsDue, of: () => cash.cardsDue(left.cardsDue) }] : []),
  ];

  return (
    <CardShell
      label={t("label")}
      help={left.carryOver ? "left" : "leftThisPeriod"}
      action={
        <div className="flex items-center gap-2">
        <HelpTip topic="carryOver" />
        <label className={cn("flex items-center gap-2", !readOnly && "cursor-pointer")}>
          <span className="hidden sm:inline">{t("carryOver")}</span>
          <span className="sm:hidden">{t("carryOverShort")}</span>
          <Switch
            size="sm"
            checked={on}
            disabled={readOnly || toggle.isPending}
            aria-label={t("carryOver")}
            onCheckedChange={(v) => toggle.mutate(v)}
          />
        </label>
        </div>
      }
    >
      <div className="grid items-end gap-x-10 gap-y-5 lg:grid-cols-[auto_minmax(0,1fr)]">
        <div>
          {canSwitch ? (
            <Tabs value={shows} onValueChange={(v) => writeStored(SHOWS_KEY, v === "bank" ? "bank" : "left")} className="mb-3.5">
              <TabsList>
                <TabsTrigger value="left">{t("showLeft")}</TabsTrigger>
                <TabsTrigger value="bank">{t("showBank")}</TabsTrigger>
              </TabsList>
            </Tabs>
          ) : null}
          <div
            className={cn(
              "font-serif text-[3rem] leading-none tracking-tight tabular-nums sm:text-[3.5rem]",
              main < 0 ? "text-status-over" : "text-primary"
            )}
          >
            <AmountButton of={asBank ? cash.available : from.total}>
              <bdi dir="ltr">
                {minus(main)}
                {formatWhole(main, locale)}
              </bdi>
            </AmountButton>
          </div>
          <p className="mt-2.5 text-[13px] text-muted-foreground tabular-nums">
            {asBank
              ? t("bankNow")
              : perDay >= 1
              ? t.rich(billsDue >= 1 ? "perDayAfterBills" : "perDay", {
                  amount: formatWhole(perDay, locale),
                  date: end,
                  a: (chunks) => <AmountButton of={() => from.perDay(perDay, days, billsAhead)}>{chunks}</AmountButton>,
                })
              : left.carryOver
                ? t("real")
                : t("thisPeriodOnly")}
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-stretch lg:justify-end">
          {steps.map((s) => (
            <div
              key={s.key}
              className="group/amount relative min-w-0 rounded-xl bg-muted/60 px-3.5 py-2.5 transition-colors hover:bg-muted sm:min-w-28"
            >
              <AmountCover of={s.of} label={s.label} />
              <dt className="flex items-center gap-1 text-[11.5px] text-muted-foreground">
                <span className="truncate">{s.label}</span>
                <HelpTip topic={s.help} className="z-10" />
              </dt>
              <dd className="mt-1 text-[1.05rem] font-semibold leading-none tabular-nums">
                <bdi dir="ltr" className={COVERED_AMOUNT}>
                  {s.first ? minus(s.amount) : s.amount < 0 ? "− " : "+ "}
                  {formatWhole(s.amount, locale)}
                </bdi>
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {left.carryOver ? <BalanceNotes data={data} cardsDue={left.cardsDue} asBank={asBank} /> : null}
    </CardShell>
  );
}

/** Under the headline: which balances are old or missing, and a way to line them up with the bank. */
export function BalanceNotes({ data, cardsDue, asBank }: { data: CashStatus; cardsDue: number; asBank: boolean }) {
  const t = useTranslations("home.left");
  const locale = useLocale() as Locale;
  const format = useFormatter();
  const nameOf = useAccountName();
  const { readOnly } = useAccess();
  const [aligning, setAligning] = useState(false);
  const stale = data.accounts.filter((a) => a.stale && !a.savings);
  const missing = data.withoutBalance[0];
  const cash = useSources().cash(data);
  const available = (chunks: ReactNode) => <AmountButton of={cash.available}>{chunks}</AmountButton>;
  const cards = (chunks: ReactNode) => <AmountButton of={() => cash.cardsDue(cardsDue)}>{chunks}</AmountButton>;
  const after = (chunks: ReactNode) => <AmountButton of={() => cash.afterCards(t("label"), cardsDue, "left")}>{chunks}</AmountButton>;
  if (readOnly && cardsDue < 1 && stale.length === 0 && !missing) return null;

  return (
    <div className="mt-4 flex flex-col gap-3 border-t border-border pt-3.5 sm:flex-row sm:items-center">
    <ul className="min-w-0 flex-1 space-y-1.5 text-[12.5px] text-muted-foreground">
      {cardsDue >= 1 ? (
        <li className="flex items-start gap-2">
          <CreditCard className="mt-px size-4 shrink-0" aria-hidden />
          <span>
            {asBank
              ? t.rich("afterCards", { c: cards, l: after, amount: formatWhole(cardsDue, locale), left: `${minus(data.available - cardsDue)}${formatWhole(data.available - cardsDue, locale)}` })
              : t.rich("cardsDue", { b: available, c: cards, bank: `${minus(data.available)}${formatWhole(data.available, locale)}`, amount: formatWhole(cardsDue, locale) })}
          </span>
        </li>
      ) : null}
      {stale.length > 0 ? (
        <li className="flex items-start gap-2 text-status-heads-up-ink">
          <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden />
          <span>
            {stale.length === 1
              ? t("stale", {
                  account: nameOf(stale[0]),
                  when: format.relativeTime(sqliteDate(stale[0].updatedAt), new Date()),
                })
              : t("staleMany", { count: stale.length })}
          </span>
        </li>
      ) : null}
      {missing ? (
        <li className="flex items-start gap-2">
          <Wallet className="mt-px size-4 shrink-0" aria-hidden />
          <span>{t("missing", { account: nameOf(missing) })}</span>
        </li>
      ) : null}
      {cardsDue < 1 && stale.length === 0 && !missing ? <li>{t("matches")}</li> : null}
    </ul>
      {readOnly ? null : (
        <Button
          variant={stale.length > 0 || missing ? "default" : "outline"}
          size="sm"
          className="shrink-0 gap-1.5 self-start sm:self-auto"
          onClick={() => setAligning(true)}
        >
          <Scale className="size-3.5" aria-hidden />
          {t("align")}
        </Button>
      )}
      <AlignBalancesDialog data={data} open={aligning} onClose={() => setAligning(false)} />
    </div>
  );
}

export function BalanceSetup({ data }: { data: CashStatus }) {
  const t = useTranslations("home.left");
  const nameOf = useAccountName();
  const { readOnly } = useAccess();
  const [target, setTarget] = useState<BalanceTarget | null>(null);
  const [adding, setAdding] = useState(false);
  if (readOnly) return null;
  const bank = data.withoutBalance[0];

  return (
    <CardShell>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
          <Wallet className="size-5.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold">{t("setupTitle")}</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground text-pretty">{t("setupBody")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {bank ? (
            <Button size="sm" onClick={() => setTarget({ credentialId: bank.credentialId, name: nameOf(bank) })}>
              {t("setBalance")}
            </Button>
          ) : null}
          <Button size="sm" variant={bank ? "outline" : "default"} onClick={() => setAdding(true)}>
            {t("addWallet")}
          </Button>
        </div>
      </div>
      <SetBalanceDialog target={target} onClose={() => setTarget(null)} />
      <ManualAccountDialog open={adding} onClose={() => setAdding(false)} />
    </CardShell>
  );
}
