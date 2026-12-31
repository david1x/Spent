"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Trash2, Undo2 } from "lucide-react";
import type { Locale } from "@/i18n/routing";
import { useAccess } from "@/components/access-provider";
import { FormError } from "@/components/manual/manual-account-dialog";
import { useManualError } from "@/components/manual/use-manual-error";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { deleteAssetValue, deleteManualTransaction } from "@/lib/api";
import type { Asset } from "@/lib/assets-types";
import { toISODay } from "@/lib/period";
import { AmountButton, type BreakdownSource } from "@/components/breakdown/breakdown";
import { cn } from "@/lib/utils";
import { useAssetKind, useAssetName } from "./asset-card";
import { dayText, signed, whole } from "./asset-format";
import { useAssetSources } from "./asset-sources";
import { AssetDialogShell } from "./form-kit";
import { HelpTip, type HelpTopic } from "@/components/ui/help-tip";

/** Everything that happened in one account: money in and out, and what it was worth. */
export function AssetDetails({ asset, onClose }: { asset: Asset | null; onClose: () => void }) {
  const kindOf = useAssetKind();
  const nameOf = useAssetName();
  return (
    <AssetDialogShell open={asset !== null} onClose={onClose} wide title={asset ? nameOf(asset) : ""} hint={asset ? kindOf(asset) : undefined}>
      {asset ? <Details asset={asset} /> : null}
    </AssetDialogShell>
  );
}

function Details({ asset }: { asset: Asset }) {
  const t = useTranslations("savings.details");
  const locale = useLocale() as Locale;
  const { readOnly } = useAccess();
  const queryClient = useQueryClient();
  const messageFor = useManualError();
  const byHand = asset.source === "manual";
  const [tab, setTab] = useState<"flows" | "values">(byHand ? "flows" : "values");
  // The row waiting for a second click, so a stray tap deletes nothing.
  const [asking, setAsking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const remove = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["assets"] });
      void queryClient.invalidateQueries();
    } catch (err) {
      setError(messageFor(err));
    }
    setAsking(null);
  };

  const from = useAssetSources();
  type Stat = { label: string; text: string; help?: HelpTopic; of: BreakdownSource };
  const stats: Stat[] = [
    { label: t("value"), text: whole(asset.value, locale), help: "assetValue", of: () => from.value(asset) },
    ...(asset.putIn !== null ? [{ label: t("putIn"), text: whole(asset.putIn, locale), help: "assetPutIn", of: () => from.putIn(asset) } as Stat] : []),
    ...(asset.gain !== null ? [{ label: t("gain"), text: signed(asset.gain, locale), of: () => from.gain(asset) }] : []),
  ];
  const removeButton = (key: string, label: string, action: () => Promise<unknown>, undo = false) => {
    if (readOnly || !byHand) return null;
    const Icon = undo ? Undo2 : Trash2;
    return asking === key ? (
      <button
        type="button"
        onClick={() => void remove(action)}
        className="shrink-0 rounded-md bg-destructive/10 px-2 py-1 text-xs font-medium text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {label}
      </button>
    ) : (
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={() => setAsking(key)}
        className="shrink-0 rounded-md p-1.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon className="size-3.5" aria-hidden />
      </button>
    );
  };
  const row = "flex items-center gap-3 py-2.5 text-[13.5px]";

  return (
    <div className="min-w-0 space-y-4">
      <dl className="grid auto-cols-fr grid-flow-col gap-2">
        {stats.map((s) => (
          <div key={s.label} className="min-w-0 rounded-xl bg-muted/60 px-3 py-2.5">
            <dt className="flex items-center gap-1 text-[11.5px] text-muted-foreground">
              <span className="truncate">{s.label}</span>
              {s.help ? <HelpTip topic={s.help} /> : null}
            </dt>
            <dd className="mt-1 truncate text-[1.05rem] leading-none font-semibold tabular-nums">
              <AmountButton of={s.of}>
                <bdi dir="ltr">{s.text}</bdi>
              </AmountButton>
            </dd>
          </div>
        ))}
      </dl>

      {byHand ? (
        <Tabs value={tab} onValueChange={(v) => setTab(v === "values" ? "values" : "flows")}>
          <TabsList>
            <TabsTrigger value="flows">{t("flows")}</TabsTrigger>
            <TabsTrigger value="values">{t("values")}</TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}
      {error ? <FormError message={error} /> : null}

      {tab === "flows" ? (
        asset.flows.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">{t("noFlows")}</p>
        ) : (
          <>
            <ul className="divide-y divide-border">
              {asset.flows.map((f) => {
                const day = toISODay(new Date(f.date));
                // Older than the opening figure, so that figure already has it.
                const early = asset.openingDate !== null && day < asset.openingDate;
                return (
                  <li key={f.id} className={row}>
                    <div className="min-w-0 flex-1">
                      <div className="truncate">
                        <bdi>{f.description}</bdi>
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {dayText(day, locale)}
                        {" · "}
                        {f.accountProvider ? t(f.amount > 0 ? "fromAccount" : "toAccount", { account: f.accountLabel || f.accountProvider }) : t("outside")}
                        {early ? ` · ${t("early")}` : ""}
                      </div>
                    </div>
                    <bdi dir="ltr" className={cn("shrink-0 font-medium tabular-nums", f.amount > 0 && "text-primary")}>
                      {signed(f.amount, locale)}
                    </bdi>
                    {removeButton(`f${f.id}`, t(f.fromBank ? "unlink" : "delete"), () => deleteManualTransaction(f.id), f.fromBank)}
                  </li>
                );
              })}
            </ul>
            {asset.flowCount > asset.flows.length ? (
              <p className="text-xs text-muted-foreground">{t("moreFlows", { count: asset.flowCount - asset.flows.length })}</p>
            ) : null}
          </>
        )
      ) : (
        <ul className="divide-y divide-border">
          {asset.values.map((v) => (
            <li key={v.day} className={row}>
              <span className="min-w-0 flex-1">{dayText(v.day, locale)}</span>
              <bdi dir="ltr" className="shrink-0 font-medium tabular-nums">
                {whole(v.value, locale)}
              </bdi>
              {removeButton(`v${v.day}`, t("delete"), () => deleteAssetValue(asset.credentialId, v.day))}
            </li>
          ))}
          {byHand && asset.openingDate ? (
            <li className={row}>
              <span className="min-w-0 flex-1">
                {dayText(asset.openingDate, locale)}
                <span className="ms-1.5 text-xs text-muted-foreground">{t("start")}</span>
              </span>
              <bdi dir="ltr" className="shrink-0 font-medium tabular-nums">
                {whole(asset.openingBalance, locale)}
              </bdi>
            </li>
          ) : null}
        </ul>
      )}
    </div>
  );
}
