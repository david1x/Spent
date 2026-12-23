"use client";

import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { toast } from "@/lib/toast";
import type { Locale } from "@/i18n/routing";
import { FormError } from "@/components/manual/manual-account-dialog";
import { useManualError } from "@/components/manual/use-manual-error";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { alignBalances } from "@/lib/api";
import { accountTailText } from "@/lib/account-tail";
import type { CashStatus } from "@/lib/cash-types";
import { currencySymbol, formatCurrency } from "@/lib/formatters";
import { translateProviderName } from "@/lib/i18n-data";
import { cn } from "@/lib/utils";
import { formatWhole } from "./home-format";

/** SQLite's datetime('now') is UTC without a zone marker. */
const sqliteDate = (value: string) => new Date(value.replace(" ", "T") + "Z");
const cents = (n: number) => Math.round(n * 100);

interface Row {
  key: string;
  credentialId: number;
  accountNumber?: string;
  name: string;
  tail: string | null;
  currency: string;
  /** What Spent has now; null when the bank never reported one. */
  balance: number | null;
  /** Shekels per unit of the account's currency. */
  rate: number;
  note: string;
  stale: boolean;
}

/**
 * Lines Spent up with the bank: one field per account, filled with what
 * Spent has, to be corrected to what the bank's own app shows now.
 */
export function AlignBalancesDialog({
  data,
  open,
  onClose,
}: {
  data: CashStatus;
  open: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("home.align");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader className="pe-8">
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("hint")}</DialogDescription>
        </DialogHeader>
        {open ? <AlignForm data={data} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function AlignForm({ data, onClose }: { data: CashStatus; onClose: () => void }) {
  const t = useTranslations("home.align");
  const tCash = useTranslations("home.cash");
  const tManual = useTranslations("manual");
  const tBanks = useTranslations("banks");
  const locale = useLocale() as Locale;
  const format = useFormatter();
  const messageFor = useManualError();
  const queryClient = useQueryClient();

  const nameOf = (a: { provider: string; label: string | null }) =>
    a.label?.trim() || translateProviderName(a.provider, a.provider, tBanks);
  // Savings aren't money to spend, so they aren't part of what's being lined up.
  const rows: Row[] = [
    ...data.accounts
      .filter((a) => !a.savings)
      .map((a) => ({
        key: `${a.credentialId}|${a.accountNumber}`,
        credentialId: a.credentialId,
        accountNumber: a.accountNumber,
        name: nameOf(a),
        tail: a.manual ? null : accountTailText(a.accountNumber),
        currency: a.currency,
        balance: Math.round(a.balance * 100) / 100,
        rate: a.balance !== 0 ? a.balanceIls / a.balance : 1,
        note: a.manual
          ? tCash("manualTag")
          : tCash(a.byUser ? "byUser" : "updatedWhen", { when: format.relativeTime(sqliteDate(a.updatedAt), new Date()) }),
        stale: a.stale,
      })),
    ...data.withoutBalance.map((a) => ({
      key: `none|${a.credentialId}`,
      credentialId: a.credentialId,
      name: nameOf(a),
      tail: null,
      currency: "ILS",
      balance: null,
      rate: 1,
      note: tCash("noBalanceRow"),
      stale: false,
    })),
  ];

  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map((r) => [r.key, r.balance === null ? "" : String(r.balance)]))
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const valueOf = (r: Row): number | null => {
    const raw = (drafts[r.key] ?? "").trim();
    const n = Number(raw);
    return raw === "" || !Number.isFinite(n) ? null : n;
  };
  const inBank = rows.reduce((s, r) => s + (valueOf(r) ?? r.balance ?? 0) * r.rate, 0);
  const cardsDue = data.left?.cardsDue ?? 0;
  const money = (n: number) => `${n < 0 ? "−" : ""}${formatWhole(n, locale)}`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (rows.some((r) => r.balance !== null && valueOf(r) === null)) {
      setError(tManual("errors.invalidBalance"));
      return;
    }
    // An old figure left as it was is confirmed: it's right as of now.
    const changed = rows.filter((r) => {
      const v = valueOf(r);
      return v !== null && (r.balance === null || r.stale || cents(v) !== cents(r.balance));
    });
    if (changed.length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      await alignBalances(
        changed.map((r) => ({ credentialId: r.credentialId, accountNumber: r.accountNumber, balance: valueOf(r)! }))
      );
      await queryClient.invalidateQueries({ queryKey: ["home"] });
      void queryClient.invalidateQueries();
      toast.success(t("saved"));
      onClose();
    } catch (err) {
      setError(messageFor(err));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <ul className="divide-y divide-border rounded-xl border border-border">
        {rows.map((r, i) => {
          const v = valueOf(r);
          const diff = v !== null && r.balance !== null ? v - r.balance : 0;
          return (
            <li key={r.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3">
              <label htmlFor={`align-${r.key}`} className="min-w-32 flex-1">
                <span className="block truncate text-sm font-medium">
                  <bdi>{r.name}</bdi>
                  {r.tail ? (
                    <bdi dir="ltr" className="mx-1.5 text-[11.5px] font-normal text-muted-foreground tabular-nums">
                      {r.tail}
                    </bdi>
                  ) : null}
                </span>
                <span
                  className={cn(
                    "block text-[11.5px] tabular-nums",
                    r.stale ? "text-status-heads-up-ink" : "text-muted-foreground"
                  )}
                >
                  {Math.abs(diff) >= 0.005 ? (
                    <span className="font-medium text-primary">
                      {t("change")}{" "}
                      <bdi dir="ltr">
                        {diff > 0 ? "+" : "−"}
                        {formatCurrency(Math.abs(diff), r.currency, locale)}
                      </bdi>
                    </span>
                  ) : (
                    r.note
                  )}
                </span>
              </label>
              <span
                dir="ltr"
                className="flex h-10 w-40 items-center gap-1.5 rounded-lg border border-input bg-background px-3 focus-within:ring-2 focus-within:ring-ring"
              >
                <span className="text-sm text-muted-foreground">{currencySymbol(r.currency)}</span>
                <input
                  id={`align-${r.key}`}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  autoFocus={i === 0}
                  onFocus={(e) => e.currentTarget.select()}
                  value={drafts[r.key] ?? ""}
                  placeholder="0"
                  onChange={(e) => {
                    setDrafts((d) => ({ ...d, [r.key]: e.target.value }));
                    setError(null);
                  }}
                  className="w-full min-w-0 bg-transparent text-end text-base font-semibold tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                />
              </span>
            </li>
          );
        })}
      </ul>

      <dl className="space-y-1.5 rounded-xl bg-muted/60 px-3.5 py-3 text-sm tabular-nums">
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">{t("inBank")}</dt>
          <dd className="font-medium">
            <bdi dir="ltr">{money(inBank)}</bdi>
          </dd>
        </div>
        {cardsDue >= 1 ? (
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{t("cardsDue")}</dt>
            <dd className="font-medium">
              <bdi dir="ltr">− {formatWhole(cardsDue, locale)}</bdi>
            </dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-4 border-t border-border pt-1.5 font-semibold">
          <dt>{t("left")}</dt>
          <dd>
            <bdi dir="ltr">{money(inBank - cardsDue)}</bdi>
          </dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground text-pretty">{t("after")}</p>

      {error ? <FormError message={error} /> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {tManual("cancel")}
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? tManual("saving") : t("save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
