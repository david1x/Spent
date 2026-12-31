"use client";

import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { FormError } from "@/components/manual/manual-account-dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { addAssetFlow, listIntegrations, setAssetValue } from "@/lib/api";
import type { Asset, AssetFlowInput, AssetType } from "@/lib/assets-types";
import { accountTailText } from "@/lib/account-tail";
import { toISODay } from "@/lib/period";
import { toast } from "@/lib/toast";
import { BANK_PROVIDERS, MANUAL_PROVIDER } from "@/lib/types";
import { cn } from "@/lib/utils";
import { dayText, signed, whole } from "./asset-format";
import { amountText, AssetDialogShell, Field, FormActions, MoneyInput, readAmount, useAssetSave } from "./form-kit";

const OUTSIDE = "outside";
/** Often paid by an employer straight from the salary, so it never shows up in the bank. */
const FROM_WORK: AssetType[] = ["pension", "hishtalmut", "gemel"];

/** Money put in, or taken out. */
export function FlowDialog({ asset, onClose }: { asset: Asset | null; onClose: () => void }) {
  const t = useTranslations("savings.flow");
  return (
    <AssetDialogShell open={asset !== null} onClose={onClose} title={t("title", { name: asset?.name ?? "" })} hint={t("hint")}>
      {asset ? <FlowForm asset={asset} onClose={onClose} /> : null}
    </AssetDialogShell>
  );
}

function FlowForm({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const t = useTranslations("savings.flow");
  const tErr = useTranslations("manual.errors");
  const locale = useLocale() as Locale;
  const { busy, error, setError, run } = useAssetSave(onClose);
  const today = toISODay(new Date());
  const [direction, setDirection] = useState<AssetFlowInput["direction"]>("in");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [picked, setPicked] = useState<string | null>(null);
  const integrations = useQuery({ queryKey: ["integrations"], queryFn: listIntegrations });

  const options = (integrations.data ?? [])
    .filter((i) => i.id !== asset.credentialId && BANK_PROVIDERS.find((b) => b.id === i.provider)?.kind === "bank")
    .flatMap((i) => {
      const accounts = i.provider !== MANUAL_PROVIDER && i.accounts.length > 0 ? i.accounts : [{ accountNumber: "" }];
      return accounts.map((a) => ({
        key: `${i.id}|${a.accountNumber}`,
        account: { credentialId: i.id, accountNumber: a.accountNumber },
        label: accounts.length > 1 ? `${i.label} ${accountTailText(a.accountNumber) ?? ""}` : i.label,
        isBank: i.provider !== MANUAL_PROVIDER,
        isAsset: i.isAsset,
      }));
    });
  const usual = FROM_WORK.includes(asset.type)
    ? undefined
    : (options.find((o) => o.isBank && !o.isAsset) ?? options.find((o) => !o.isAsset));
  const key = picked ?? usual?.key ?? OUTSIDE;
  const chosen = options.find((o) => o.key === key);
  const outside = t(direction === "in" ? "outsideIn" : "outsideOut");
  const nameOf = (k: string) => (k === OUTSIDE ? outside : (options.find((o) => o.key === k)?.label ?? ""));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = readAmount(amount);
    if (!value) return setError(tErr("invalidAmount"));
    void run(async () => {
      await addAssetFlow(asset.credentialId, { direction, amount: value, date, account: chosen?.account ?? null, note: null });
      toast.success(t(direction === "in" ? "doneIn" : "doneOut", { amount: whole(value, locale), name: asset.name }));
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
        {(["in", "out"] as const).map((d) => (
          <button
            key={d}
            type="button"
            role="radio"
            aria-checked={direction === d}
            onClick={() => setDirection(d)}
            className={cn(
              "h-9 rounded-md text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              direction === d ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t(d === "in" ? "in" : "out")}
          </button>
        ))}
      </div>
      <MoneyInput id="flow-amount" big autoFocus label={t("amount")} value={amount} onChange={setAmount} />
      <Field label={t(direction === "in" ? "from" : "to")} help={direction === "in" ? "flowFrom" : "flowTo"} hint={chosen?.isBank ? t("bankHint") : key === OUTSIDE ? t("outsideHint") : undefined}>
        <Select value={key} onValueChange={(v) => v && setPicked(v)}>
          <SelectTrigger className="w-full data-[size=default]:h-9">
            <SelectValue>{(v: string) => <bdi>{nameOf(v)}</bdi>}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o.key} value={o.key}>
                <bdi>{o.label}</bdi>
              </SelectItem>
            ))}
            <SelectItem value={OUTSIDE}>{outside}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field
        label={t("date")}
        htmlFor="flow-date"
        hint={date < asset.valueDay ? t("beforeValue", { date: dayText(asset.valueDay, locale) }) : undefined}
      >
        <Input id="flow-date" type="date" value={date} max={today} className="h-9" onChange={(e) => setDate(e.target.value)} />
      </Field>
      {error ? <FormError message={error} /> : null}
      <FormActions busy={busy} onCancel={onClose} />
    </form>
  );
}

/** "It's worth this much now", as read in the fund's or the broker's own app. */
export function ValueDialog({ asset, onClose }: { asset: Asset | null; onClose: () => void }) {
  const t = useTranslations("savings.value");
  return (
    <AssetDialogShell open={asset !== null} onClose={onClose} title={t("title", { name: asset?.name ?? "" })} hint={t("hint")}>
      {asset ? <ValueForm asset={asset} onClose={onClose} /> : null}
    </AssetDialogShell>
  );
}

function ValueForm({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const t = useTranslations("savings.value");
  const tErr = useTranslations("manual.errors");
  const locale = useLocale() as Locale;
  const { busy, error, setError, run } = useAssetSave(onClose);
  const today = toISODay(new Date());
  const [text, setText] = useState(amountText(asset.value));
  const [date, setDate] = useState(today);
  const value = readAmount(text);
  const change = value === null || date !== today ? 0 : value - asset.value;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value === null) return setError(tErr("invalidBalance"));
    void run(async () => {
      await setAssetValue(asset.credentialId, date, value);
      toast.success(t("saved"));
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <MoneyInput id="value-amount" big autoFocus label={t("amount")} value={text} onChange={setText} />
      <p className="-mt-2 text-xs text-muted-foreground">
        {t("before", { amount: whole(asset.value, locale) })}
        {Math.abs(change) >= 1 ? (
          <>
            {" · "}
            <bdi dir="ltr" className="font-semibold text-foreground tabular-nums">
              {signed(change, locale)}
            </bdi>
          </>
        ) : null}
      </p>
      <Field label={t("date")} hint={t("dateHint")} htmlFor="value-date">
        <Input
          id="value-date"
          type="date"
          value={date}
          min={asset.openingDate ?? undefined}
          max={today}
          className="h-9"
          onChange={(e) => setDate(e.target.value)}
        />
      </Field>
      {error ? <FormError message={error} /> : null}
      <FormActions busy={busy} onCancel={onClose} />
    </form>
  );
}
