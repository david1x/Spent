"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import type { Locale } from "@/i18n/routing";
import { FormError } from "@/components/manual/manual-account-dialog";
import { Switch } from "@/components/ui/switch";
import { getAssets, linkToAsset } from "@/lib/api";
import type { AssetType } from "@/lib/assets-types";
import { toast } from "@/lib/toast";
import { MANUAL_ACCOUNT_NUMBER } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AssetDialog } from "./asset-dialog";
import { ASSET_ICONS, dayText, PURPOSE_COLOR, whole } from "./asset-format";
import { AssetDialogShell, FormActions, useAssetSave } from "./form-kit";

/** A payment the bank reported that went to savings (or came back from there). */
export interface LinkTarget {
  transactionId: number;
  description: string;
  /** Signed: negative left the bank. */
  amount: number;
  date: string;
  /** How many payments look like it, when known. */
  count?: number;
  type?: AssetType;
}

/** Which account did this payment go to? Once answered, others like it follow. */
export function LinkDialog({ target, onClose }: { target: LinkTarget | null; onClose: () => void }) {
  const t = useTranslations("savings.link");
  return (
    <AssetDialogShell
      open={target !== null}
      onClose={onClose}
      title={t(target && target.amount > 0 ? "titleIn" : "titleOut")}
      hint={t(target && target.amount > 0 ? "hintIn" : "hintOut")}
    >
      {target ? <LinkForm target={target} onClose={onClose} /> : null}
    </AssetDialogShell>
  );
}

const NEW = "new";

function LinkForm({ target, onClose }: { target: LinkTarget; onClose: () => void }) {
  const t = useTranslations("savings.link");
  const locale = useLocale() as Locale;
  const { busy, error, run } = useAssetSave(onClose);
  const { data, isLoading } = useQuery({ queryKey: ["assets"], queryFn: getAssets });
  const [picked, setPicked] = useState<string | null>(null);
  const [always, setAlways] = useState(true);
  const [creating, setCreating] = useState(false);
  const assets = data?.assets ?? [];
  const keyOf = (a: { credentialId: number; accountNumber: string }) => `${a.credentialId}|${a.accountNumber}`;
  const usual = assets.find((a) => a.type === target.type) ?? (assets.length === 1 && !target.type ? assets[0] : undefined);
  const key = picked ?? (usual ? keyOf(usual) : assets.length === 0 ? NEW : null);

  const link = async (account: { credentialId: number; accountNumber: string }, name: string) => {
    const { linked } = await linkToAsset({ transactionId: target.transactionId, ...account, always });
    toast.success(t("done", { count: linked, name }));
  };

  const rows = [
    ...assets.map((a) => ({ key: keyOf(a), label: a.name, detail: whole(a.value, locale), Icon: ASSET_ICONS[a.type], color: PURPOSE_COLOR[a.purpose] })),
    { key: NEW, label: t("newAccount"), detail: "", Icon: Plus, color: undefined },
  ];

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (key === NEW) return setCreating(true);
          const asset = assets.find((a) => keyOf(a) === key);
          if (asset) void run(() => link({ credentialId: asset.credentialId, accountNumber: asset.accountNumber }, asset.name));
        }}
        className="space-y-4"
      >
        <div className="flex items-baseline justify-between gap-3 rounded-xl bg-muted/60 px-3.5 py-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">
              <bdi>{target.description}</bdi>
            </div>
            <div className="text-xs text-muted-foreground">{dayText(target.date, locale)}</div>
          </div>
          <bdi dir="ltr" className="shrink-0 font-semibold tabular-nums">
            {whole(Math.abs(target.amount), locale)}
          </bdi>
        </div>

        <div role="radiogroup" className="space-y-1.5" aria-busy={isLoading}>
          {isLoading
            ? null
            : rows.map((row) => (
                <button
                  key={row.key}
                  type="button"
                  role="radio"
                  aria-checked={key === row.key}
                  onClick={() => setPicked(row.key)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-start text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                    key === row.key ? "border-primary bg-primary/8" : "border-border hover:bg-muted"
                  )}
                >
                  <row.Icon className="size-4.5 shrink-0 text-muted-foreground" style={{ color: row.color }} aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    <bdi>{row.label}</bdi>
                  </span>
                  <bdi dir="ltr" className="shrink-0 text-[13px] text-muted-foreground tabular-nums">
                    {row.detail}
                  </bdi>
                </button>
              ))}
        </div>

        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/40 px-3.5 py-3">
          <Switch className="mt-0.5" checked={always} onCheckedChange={setAlways} />
          <span>
            <span className="block text-sm font-medium">{t("always")}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {target.count && target.count > 1 ? t("alwaysCount", { count: target.count }) : t("alwaysHint")}
            </span>
          </span>
        </label>

        {error ? <FormError message={error} /> : null}
        <FormActions busy={busy} disabled={key === null} onCancel={onClose} label={key === NEW ? t("next") : t("submit")} />
      </form>
      <AssetDialog
        open={creating}
        asset={null}
        draft={{ type: target.type ?? "savings" }}
        onClose={() => setCreating(false)}
        onCreated={async (id) => {
          await link({ credentialId: id, accountNumber: MANUAL_ACCOUNT_NUMBER }, t("theNewAccount"));
          onClose();
        }}
      />
    </>
  );
}
