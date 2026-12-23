"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { CreditCard, TriangleAlert, Wallet } from "lucide-react";
import { toast } from "sonner";
import type { Locale } from "@/i18n/routing";
import { useAccess } from "@/components/access-provider";
import { ManualAccountDialog } from "@/components/manual/manual-account-dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { getCash, updateSettings } from "@/lib/api";
import type { CashStatus } from "@/lib/cash-types";
import { translateProviderName } from "@/lib/i18n-data";
import { cn } from "@/lib/utils";
import { CardShell, CardSkeleton } from "./card-shell";
import { bcpFor, formatWhole, parseLocalDate } from "./home-format";
import { SetBalanceDialog, type BalanceTarget } from "./set-balance-dialog";

/** SQLite's datetime('now') is UTC without a zone marker. */
const sqliteDate = (value: string) => new Date(value.replace(" ", "T") + "Z");

const minus = (n: number) => (n < 0 ? "−" : "");

/**
 * The one number to look at: what's really left, with last month's leftover
 * carried in, and how it adds up. Without any balance it offers to set one.
 */
export function LeftCard() {
  const t = useTranslations("home.left");
  const { data, isLoading } = useQuery({ queryKey: ["home", "cash"], queryFn: getCash });
  if (isLoading) return <CardSkeleton label={t("label")} height={150} />;
  if (!data) return null;
  return data.left ? <Left data={data} left={data.left} /> : <Setup data={data} />;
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
  const end = parseLocalDate(data.periodEnd).toLocaleDateString(bcpFor(locale), { day: "numeric", month: "short" });
  const steps = [
    ...(left.carryOver ? [{ key: "carriedIn", label: t("carriedIn"), amount: left.carriedIn, first: true }] : []),
    { key: "income", label: t("income"), amount: left.income, first: !left.carryOver },
    { key: "spent", label: t("spent"), amount: -left.spent },
    ...(left.carryOver && Math.abs(left.other) >= 1
      ? [{ key: "other", label: t("other"), amount: left.other, hint: t("otherHint") }]
      : []),
  ];

  return (
    <CardShell
      label={t("label")}
      action={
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
      }
    >
      <div className="grid items-end gap-x-10 gap-y-5 lg:grid-cols-[auto_minmax(0,1fr)]">
        <div>
          <div
            className={cn(
              "font-serif text-[3rem] leading-none tracking-tight tabular-nums sm:text-[3.5rem]",
              left.left < 0 ? "text-status-over" : "text-primary"
            )}
          >
            <bdi dir="ltr">
              {minus(left.left)}
              {formatWhole(left.left, locale)}
            </bdi>
          </div>
          <p className="mt-2.5 text-[13px] text-muted-foreground tabular-nums">
            {left.left > 0
              ? t("perDay", { amount: formatWhole(left.left / days, locale), date: end })
              : left.carryOver
                ? t("real")
                : t("thisPeriodOnly")}
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-stretch lg:justify-end">
          {steps.map((s) => (
            <div key={s.key} title={s.hint} className="min-w-0 rounded-xl bg-muted/60 px-3.5 py-2.5 sm:min-w-28">
              <dt className="truncate text-[11.5px] text-muted-foreground">{s.label}</dt>
              <dd className="mt-1 text-[1.05rem] font-semibold leading-none tabular-nums">
                <bdi dir="ltr">
                  {s.first ? minus(s.amount) : s.amount < 0 ? "− " : "+ "}
                  {formatWhole(s.amount, locale)}
                </bdi>
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {left.carryOver ? <Notes data={data} cardsDue={left.cardsDue} /> : null}
    </CardShell>
  );
}

function Notes({ data, cardsDue }: { data: CashStatus; cardsDue: number }) {
  const t = useTranslations("home.left");
  const locale = useLocale() as Locale;
  const format = useFormatter();
  const nameOf = useAccountName();
  const { readOnly } = useAccess();
  const [target, setTarget] = useState<BalanceTarget | null>(null);
  const stale = data.accounts.filter((a) => a.stale && !a.savings);
  const missing = data.withoutBalance[0];
  if (cardsDue < 1 && stale.length === 0 && !missing) return null;

  return (
    <ul className="mt-4 space-y-1.5 border-t border-border pt-3.5 text-[12.5px] text-muted-foreground">
      {cardsDue >= 1 ? (
        <li className="flex items-start gap-2">
          <CreditCard className="mt-px size-4 shrink-0" aria-hidden />
          <span>{t("cardsDue", { amount: formatWhole(cardsDue, locale) })}</span>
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
          <span>
            {t("missing", { account: nameOf(missing) })}{" "}
            {readOnly ? null : (
              <button
                type="button"
                onClick={() => setTarget({ credentialId: missing.credentialId, name: nameOf(missing) })}
                className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t("setBalance")}
              </button>
            )}
          </span>
        </li>
      ) : null}
      <SetBalanceDialog target={target} onClose={() => setTarget(null)} />
    </ul>
  );
}

function Setup({ data }: { data: CashStatus }) {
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
