"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Target, Trash2 } from "lucide-react";
import { FormError } from "@/components/manual/manual-account-dialog";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { createAsset, deleteAsset, setAssetGoal, updateAsset } from "@/lib/api";
import { ASSET_TYPES, purposeOf, type Asset, type AssetInput, type AssetPurpose, type AssetType } from "@/lib/assets-types";
import { toISODay } from "@/lib/period";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { ASSET_ICONS, PURPOSE_COLOR } from "./asset-format";
import { amountText, AssetDialogShell, Field, FormActions, MoneyInput, readAmount, useAssetSave } from "./form-kit";

/** What a new account starts from. */
export interface AssetDraft {
  type: AssetType;
  /** Left out, the kind's own name is used. */
  name?: string;
}

/** Create or edit a savings or investment account kept by hand. */
export function AssetDialog({
  open,
  asset,
  draft,
  onClose,
  onCreated,
}: {
  open: boolean;
  asset: Asset | null;
  draft: AssetDraft;
  onClose: () => void;
  onCreated?: (id: number) => Promise<void>;
}) {
  const t = useTranslations("savings.form");
  return (
    <AssetDialogShell open={open} onClose={onClose} title={asset ? t("editTitle") : t("createTitle")} hint={asset ? undefined : t("createHint")}>
      <AssetForm key={asset?.credentialId ?? "new"} asset={asset} draft={draft} onClose={onClose} onCreated={onCreated} />
    </AssetDialogShell>
  );
}

function AssetForm({
  asset,
  draft,
  onClose,
  onCreated,
}: {
  asset: Asset | null;
  draft: AssetDraft;
  onClose: () => void;
  onCreated?: (id: number) => Promise<void>;
}) {
  const t = useTranslations("savings.form");
  const tTypes = useTranslations("savings.types");
  const tErr = useTranslations("manual.errors");
  const { busy, error, setError, run } = useAssetSave(onClose);
  const today = toISODay(new Date());
  const [type, setType] = useState<AssetType>(asset?.type ?? draft.type);
  // Null until typed: then the kind's own name is used.
  const [typedName, setTypedName] = useState<string | null>(asset?.name ?? draft.name ?? null);
  const [balance, setBalance] = useState(amountText(asset?.openingBalance));
  const [putIn, setPutIn] = useState(amountText(asset?.openingPutIn));
  const [date, setDate] = useState(asset?.openingDate ?? today);
  const [hasGoal, setHasGoal] = useState(asset?.goal != null);
  const [target, setTarget] = useState(amountText(asset?.goal?.target));
  const [targetDay, setTargetDay] = useState(asset?.goal?.targetDay ?? "");
  const [confirming, setConfirming] = useState(false);
  const name = typedName ?? tTypes(type);
  const purpose = purposeOf(type) ?? "savings";

  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const openingBalance = readAmount(balance, 0);
    const openingPutIn = readAmount(putIn);
    const goalTarget = readAmount(target);
    if (openingBalance === null) return setError(tErr("invalidBalance"));
    if (purpose === "investment" && putIn.trim() !== "" && openingPutIn === null) return setError(tErr("invalidAmount"));
    if (hasGoal && !goalTarget) return setError(tErr("invalidGoal"));
    const input: AssetInput = {
      type,
      name: name.trim(),
      openingBalance,
      openingDate: date,
      openingPutIn: purpose === "investment" ? openingPutIn : null,
      goal: hasGoal && goalTarget ? { target: goalTarget, targetDay: targetDay || null } : null,
    };
    void run(async () => {
      if (asset) {
        await updateAsset(asset.credentialId, input);
        toast.success(t("saved"));
        return;
      }
      const { id } = await createAsset(input);
      if (onCreated) await onCreated(id);
      else toast.success(t("created", { name: input.name }));
    });
  };

  if (confirming && asset) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-pretty">{t("deleteConfirm", { name: asset.name })}</p>
        <p className="text-sm text-muted-foreground text-pretty">{t("deleteEffect")}</p>
        {error ? <FormError message={error} /> : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
            {t("deleteNo")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await deleteAsset(asset.credentialId);
                toast.success(t("deleted", { name: asset.name }));
              })
            }
          >
            {t("deleteYes")}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div role="radiogroup" aria-label={t("kind")} className="space-y-3">
        {(Object.keys(ASSET_TYPES) as AssetPurpose[]).map((group) => (
          <div key={group}>
            <div className="mb-1.5 text-[12px] font-medium text-muted-foreground">{t(group)}</div>
            <div className="grid grid-cols-3 gap-1.5">
              {ASSET_TYPES[group].map((option) => {
                const Icon = ASSET_ICONS[option];
                const on = type === option;
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setType(option)}
                    className={cn(
                      "flex min-h-15 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-center text-[12.5px] leading-tight font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                      on ? "border-primary bg-primary/8 text-foreground" : "border-border text-muted-foreground hover:bg-muted"
                    )}
                  >
                    <Icon className="size-4.5" style={on ? { color: PURPOSE_COLOR[group] } : undefined} aria-hidden />
                    {tTypes(option)}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <Field label={t("name")} htmlFor="asset-name">
        <Input id="asset-name" value={name} maxLength={60} onChange={(e) => setTypedName(e.target.value)} />
      </Field>

      {asset ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("startBalance")} help="assetStart" htmlFor="asset-balance">
            <MoneyInput id="asset-balance" value={balance} onChange={setBalance} />
          </Field>
          <Field label={t("startDate")} help="assetStartDate" htmlFor="asset-date">
            <Input id="asset-date" type="date" value={date} max={today} className="h-9" onChange={(e) => setDate(e.target.value)} />
          </Field>
          <p className="col-span-2 -mt-1 text-xs text-muted-foreground text-pretty">{t("startHint")}</p>
        </div>
      ) : (
        <Field label={t("balance")} help="assetValue" hint={t("balanceHint")} htmlFor="asset-balance">
          <MoneyInput id="asset-balance" big value={balance} onChange={setBalance} />
        </Field>
      )}

      {purpose === "investment" ? (
        <Field label={asset ? t("startPutIn") : t("putIn")} help="assetPutIn" hint={t("putInHint")} htmlFor="asset-put-in">
          <MoneyInput id="asset-put-in" value={putIn} placeholder={t("optional")} onChange={setPutIn} />
        </Field>
      ) : null}

      <div className="rounded-xl border border-border bg-muted/40 px-3.5 py-3">
        <label className="flex cursor-pointer items-center gap-3">
          <Target className="size-4.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 text-sm font-medium">{t("goal")}</span>
          <Switch checked={hasGoal} onCheckedChange={setHasGoal} />
        </label>
        {hasGoal ? (
          <GoalFields target={target} setTarget={setTarget} day={targetDay} setDay={setTargetDay} />
        ) : null}
      </div>

      {error ? <FormError message={error} /> : null}
      <FormActions
        busy={busy}
        disabled={name.trim() === ""}
        onCancel={onClose}
        label={asset ? undefined : t("create")}
        start={
          asset ? (
            <Button type="button" variant="ghost" className="text-destructive" disabled={busy} onClick={() => setConfirming(true)}>
              <Trash2 />
              {t("delete")}
            </Button>
          ) : undefined
        }
      />
    </form>
  );
}

function GoalFields({
  target,
  setTarget,
  day,
  setDay,
}: {
  target: string;
  setTarget: (v: string) => void;
  day: string;
  setDay: (v: string) => void;
}) {
  const t = useTranslations("savings.form");
  return (
    <div className="mt-3 grid grid-cols-2 gap-3">
      <Field label={t("goalAmount")} help="goalAmount" htmlFor="asset-goal">
        <MoneyInput id="asset-goal" value={target} onChange={setTarget} />
      </Field>
      <Field label={t("goalDay")} help="goalDay" htmlFor="asset-goal-day">
        <Input
          id="asset-goal-day"
          type="date"
          value={day}
          min={toISODay(new Date())}
          className="h-9 bg-background"
          onChange={(e) => setDay(e.target.value)}
        />
      </Field>
    </div>
  );
}

/** The only thing to set on a savings account the bank reports by itself. */
export function GoalDialog({ asset, onClose }: { asset: Asset | null; onClose: () => void }) {
  const t = useTranslations("savings.form");
  return (
    <AssetDialogShell open={asset !== null} onClose={onClose} title={t("goalTitle", { name: asset?.name ?? "" })} hint={t("goalHint")}>
      {asset ? <GoalForm asset={asset} onClose={onClose} /> : null}
    </AssetDialogShell>
  );
}

function GoalForm({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const t = useTranslations("savings.form");
  const tErr = useTranslations("manual.errors");
  const { busy, error, setError, run } = useAssetSave(onClose);
  const [target, setTarget] = useState(amountText(asset.goal?.target));
  const [day, setDay] = useState(asset.goal?.targetDay ?? "");
  const save = (goal: AssetInput["goal"]) =>
    void run(async () => {
      await setAssetGoal(asset.credentialId, asset.accountNumber, goal);
      toast.success(t("saved"));
    });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const amount = readAmount(target);
        if (!amount) return setError(tErr("invalidGoal"));
        save({ target: amount, targetDay: day || null });
      }}
      className="space-y-4"
    >
      <GoalFields target={target} setTarget={setTarget} day={day} setDay={setDay} />
      {error ? <FormError message={error} /> : null}
      <FormActions
        busy={busy}
        onCancel={onClose}
        start={
          asset.goal ? (
            <Button type="button" variant="ghost" className="text-destructive" disabled={busy} onClick={() => save(null)}>
              <Trash2 />
              {t("goalRemove")}
            </Button>
          ) : undefined
        }
      />
    </form>
  );
}
