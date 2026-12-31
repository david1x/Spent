"use client";

import { useLocale, useTranslations } from "next-intl";
import { ArrowDownUp, Eye, MoreVertical, Pencil, RefreshCw, Target, TriangleAlert } from "lucide-react";
import type { Locale } from "@/i18n/routing";
import { useAccess } from "@/components/access-provider";
import { tintFor } from "@/components/home/home-format";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { accountTailText } from "@/lib/account-tail";
import type { Asset, AssetGoal } from "@/lib/assets-types";
import { translateProviderName } from "@/lib/i18n-data";
import { AmountButton } from "@/components/breakdown/breakdown";
import { cn } from "@/lib/utils";
import { useAssetSources } from "./asset-sources";
import { ASSET_ICONS, dayText, monthText, PURPOSE_COLOR, signed, whole } from "./asset-format";

export interface AssetActions {
  details: (asset: Asset) => void;
  flow: (asset: Asset) => void;
  value: (asset: Asset) => void;
  edit: (asset: Asset) => void;
  goal: (asset: Asset) => void;
}

/** What kind of account it is; more general when its name already says so. */
export function useAssetKind(): (asset: Asset) => string {
  const t = useTranslations("savings");
  return (a) => (a.name === t(`types.${a.type}`) ? t(`section.${a.purpose}`) : t(`types.${a.type}`));
}

/** The user's name for it, or the bank's. */
export function useAssetName(): (asset: Asset) => string {
  const tBanks = useTranslations("banks");
  return (a) => a.name || translateProviderName(a.provider, a.provider, tBanks);
}

export function AssetCard({ asset, actions }: { asset: Asset; actions: AssetActions }) {
  const t = useTranslations("savings.card");
  const kindOf = useAssetKind();
  const locale = useLocale() as Locale;
  const { readOnly } = useAccess();
  const nameOf = useAssetName();
  const Icon = ASSET_ICONS[asset.type];
  const color = PURPOSE_COLOR[asset.purpose];
  const byHand = asset.source === "manual";
  const from = useAssetSources();

  return (
    <article className="flex min-w-0 flex-col rounded-xl border border-border bg-card p-4.5 shadow-(--card-shadow)">
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl" style={{ background: tintFor(color, 16), color }}>
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-semibold">
            <button
              type="button"
              onClick={() => actions.details(asset)}
              className="max-w-full truncate rounded-sm outline-none hover:underline hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <bdi>{nameOf(asset)}</bdi>
            </button>
          </h3>
          <p className="truncate text-xs text-muted-foreground">{byHand ? kindOf(asset) : t("fromBank")}
            {byHand ? null : (
              // A bank can report several, all under one name.
              <bdi dir="ltr" className="ms-1.5 tabular-nums">
                {accountTailText(asset.accountNumber)}
              </bdi>
            )}</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button variant="ghost" size="icon-sm" className="-me-1.5 shrink-0" aria-label={t("more", { name: nameOf(asset) })}>
                <MoreVertical className="size-4" />
              </Button>
            }
          />
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onClick={() => actions.details(asset)}>
              <Eye className="size-3.5" />
              {t("details")}
            </DropdownMenuItem>
            {readOnly ? null : (
              <DropdownMenuItem onClick={() => (byHand ? actions.edit(asset) : actions.goal(asset))}>
                {byHand ? <Pencil className="size-3.5" /> : <Target className="size-3.5" />}
                {t(byHand ? "edit" : asset.goal ? "goalChange" : "goalSet")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="mt-4 font-serif text-[1.875rem] leading-none tabular-nums">
        <AmountButton of={() => from.value(asset)}>
          <bdi dir="ltr">{whole(asset.value, locale)}</bdi>
        </AmountButton>
      </div>
      <Growth asset={asset} />

      {asset.goal ? <GoalBar goal={asset.goal} value={asset.value} color={color} /> : null}

      <div className="mt-auto pt-4">
        {asset.stale ? (
          <p className="mb-2.5 flex items-start gap-1.5 text-xs text-status-heads-up-ink">
            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
            {t("stale", { date: dayText(asset.valueDay, locale) })}
          </p>
        ) : null}
        {readOnly || !byHand ? null : (
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" size="sm" onClick={() => actions.flow(asset)}>
              <ArrowDownUp />
              {t("flow")}
            </Button>
            <Button variant={asset.stale ? "default" : "outline"} size="sm" onClick={() => actions.value(asset)}>
              <RefreshCw />
              {t("value")}
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}

function Growth({ asset }: { asset: Asset }) {
  const t = useTranslations("savings.card");
  const locale = useLocale() as Locale;
  const { gain, putIn, gainRate, monthly } = asset;
  const from = useAssetSources();
  const line = "mt-2 text-[12.5px] text-muted-foreground";
  if (gain === null || putIn === null) return <p className={line}>{t("reported", { date: dayText(asset.valueDay, locale) })}</p>;
  return (
    <div className={cn(line, "space-y-0.5")}>
      {Math.abs(gain) >= 1 ? (
        <p>
          {t.rich("putIn", {
            amount: whole(putIn, locale),
            a: (chunks) => <AmountButton of={() => from.putIn(asset)}>{chunks}</AmountButton>,
          })}
          {" · "}
          <span className={cn("font-medium", gain > 0 ? "text-primary" : "text-status-over")}>
            {t(gain > 0 ? "gain" : "loss")}{" "}
            <AmountButton of={() => from.gain(asset)}>
              <bdi dir="ltr" className="tabular-nums">
                {signed(gain, locale)}
                {gainRate !== null && Math.abs(gainRate) >= 0.0005 ? ` (${(Math.abs(gainRate) * 100).toFixed(1)}%)` : ""}
              </bdi>
            </AmountButton>
          </span>
        </p>
      ) : null}
      {monthly >= 1 ? (
        <p>
          {t.rich("monthly", {
            amount: whole(monthly, locale),
            a: (chunks) => <AmountButton of={() => from.monthly(asset)}>{chunks}</AmountButton>,
          })}
        </p>
      ) : null}
    </div>
  );
}

export function GoalBar({ goal, value, color }: { goal: AssetGoal; value: number; color: string }) {
  const t = useTranslations("savings.goal");
  const locale = useLocale() as Locale;
  const percent = Math.floor(goal.progress * 100);
  const done = value >= goal.target;
  return (
    <div className="mt-4">
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[12.5px]">
        <span className="min-w-0 truncate">{t("of", { target: whole(goal.target, locale) })}</span>
        <span className="shrink-0 font-semibold tabular-nums">{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={t("of", { target: whole(goal.target, locale) })}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full" style={{ width: `${Math.max(goal.progress * 100, value > 0 ? 2 : 0)}%`, background: color }} />
      </div>
      <p className={cn("mt-1.5 text-xs text-muted-foreground text-pretty", goal.onTrack === false && !done && "text-status-heads-up-ink")}>
        {done
          ? t("done")
          : goal.targetDay && goal.neededPerMonth !== null
            ? t(goal.onTrack ? "onTrack" : "behind", {
                amount: whole(goal.neededPerMonth, locale),
                date: dayText(goal.targetDay, locale),
              })
            : goal.expectedMonth
              ? t("expected", { month: monthText(goal.expectedMonth, locale) })
              : t("noPace", { amount: whole(goal.target - value, locale) })}
      </p>
    </div>
  );
}
