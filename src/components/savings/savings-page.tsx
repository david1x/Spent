"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { HelpCircle, PiggyBank, Plus, TrendingUp } from "lucide-react";
import type { Locale } from "@/i18n/routing";
import { useAccess } from "@/components/access-provider";
import { CardShell, CardSkeleton } from "@/components/home/card-shell";
import { useAmountsHidden } from "@/components/layout/amounts-toggle";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { dismissAssetSuggestion, getAssets } from "@/lib/api";
import type { Asset, AssetPurpose, AssetsPayload, AssetSuggestion } from "@/lib/assets-types";
import { toISODay } from "@/lib/period";
import { toast } from "@/lib/toast";
import { AssetCard, type AssetActions } from "./asset-card";
import { AssetDetails } from "./asset-details";
import { AssetDialog, GoalDialog, type AssetDraft } from "./asset-dialog";
import { ASSET_ICONS, whole } from "./asset-format";
import { LinkDialog, type LinkTarget } from "./link-dialog";
import { FlowDialog, ValueDialog } from "./money-dialogs";
import { NetWorthCard, SavedCard } from "./overview-cards";
import { HelpTip } from "@/components/ui/help-tip";
import { AllAccounts, AmountButton } from "@/components/breakdown/breakdown";
import { useAssetSources } from "./asset-sources";

const STACK = "flex flex-col gap-4 md:gap-5 lg:gap-6";
const TOP_ROW = "grid grid-cols-[minmax(0,1fr)] gap-4 md:gap-5 lg:gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]";

type Open = { kind: "details" | "flow" | "value" | "edit" | "goal"; key: string };
const keyOf = (a: Asset) => `${a.credentialId}|${a.accountNumber}`;

export function SavingsPage() {
  useAmountsHidden();
  const t = useTranslations("savings");
  const { readOnly } = useAccess();
  const { data, isError } = useQuery({ queryKey: ["assets"], queryFn: getAssets });
  const [open, setOpen] = useState<Open | null>(null);
  const [draft, setDraft] = useState<AssetDraft | null>(null);
  const [link, setLink] = useState<LinkTarget | null>(null);

  // By key, so an open dialog follows the refreshed figures.
  const current = data?.assets.find((a) => keyOf(a) === open?.key) ?? null;
  const shown = (kind: Open["kind"]) => (open?.kind === kind ? current : null);
  const close = () => setOpen(null);
  const opener = (kind: Open["kind"]) => (asset: Asset) => setOpen({ kind, key: keyOf(asset) });
  const actions: AssetActions = {
    details: opener("details"),
    flow: opener("flow"),
    value: opener("value"),
    edit: opener("edit"),
    goal: opener("goal"),
  };
  const add = (purpose: AssetPurpose) => setDraft({ type: purpose === "savings" ? "savings" : "brokerage" });

  return (
    <AllAccounts>
      <PageHeader
        title={t("pageTitle")}
        actions={
          readOnly || !data || data.assets.length === 0 ? undefined : (
            // On a phone the tiles further down do this, and there is a + on screen already.
            <Button size="sm" className="max-sm:hidden" onClick={() => add("savings")}>
              <Plus />
              {t("add")}
            </Button>
          )
        }
      />
      <div className="p-4 md:p-6 lg:p-8">
        {isError ? (
          <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">{t("error")}</p>
        ) : !data ? (
          <div className={STACK}>
            <div className={TOP_ROW}>
              <CardSkeleton height={330} />
              <CardSkeleton height={330} />
            </div>
            <CardSkeleton height={160} />
          </div>
        ) : (
          <div className={STACK}>
            {data.assets.length === 0 ? (
              <Empty readOnly={readOnly} onAdd={add} />
            ) : (
              <div className={TOP_ROW}>
                <NetWorthCard data={data} />
                <SavedCard data={data} />
              </div>
            )}
            {readOnly || data.suggestions.length === 0 ? null : <Suggestions items={data.suggestions} onPick={setLink} />}
            {data.assets.length > 0
              ? (["savings", "investment"] as const).map((purpose) => (
                  <Section key={purpose} purpose={purpose} data={data} actions={actions} readOnly={readOnly} onAdd={add} />
                ))
              : null}
          </div>
        )}
      </div>

      <AssetDetails asset={shown("details")} onClose={close} />
      <FlowDialog asset={shown("flow")} onClose={close} />
      <ValueDialog asset={shown("value")} onClose={close} />
      <GoalDialog asset={shown("goal")} onClose={close} />
      <AssetDialog open={shown("edit") !== null} asset={shown("edit")} draft={{ type: "savings" }} onClose={close} />
      <AssetDialog open={draft !== null} asset={null} draft={draft ?? { type: "savings" }} onClose={() => setDraft(null)} />
      <LinkDialog target={link} onClose={() => setLink(null)} />
    </AllAccounts>
  );
}

function Section({
  purpose,
  data,
  actions,
  readOnly,
  onAdd,
}: {
  purpose: AssetPurpose;
  data: AssetsPayload;
  actions: AssetActions;
  readOnly: boolean;
  onAdd: (purpose: AssetPurpose) => void;
}) {
  const t = useTranslations("savings.section");
  const locale = useLocale() as Locale;
  const from = useAssetSources();
  const assets = data.assets.filter((a) => a.purpose === purpose);
  const Icon = purpose === "savings" ? PiggyBank : TrendingUp;
  if (assets.length === 0 && readOnly) return null;
  return (
    <section>
      <div className="mb-3 flex items-baseline gap-2.5 px-0.5">
        <h2 className="text-[15px] font-semibold">{t(purpose)}</h2>
        <HelpTip topic={purpose === "savings" ? "savingsAccounts" : "investmentAccounts"} className="self-center" />
        {assets.length > 1 ? (
          <span className="text-[13px] text-muted-foreground tabular-nums">
            <AmountButton of={() => from.purpose(data, purpose)}>
              <bdi dir="ltr">{whole(purpose === "savings" ? data.totals.savings : data.totals.investments, locale)}</bdi>
            </AmountButton>
          </span>
        ) : null}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[repeat(2,minmax(0,1fr))] xl:grid-cols-[repeat(3,minmax(0,1fr))]">
        {assets.map((a) => (
          <AssetCard key={keyOf(a)} asset={a} actions={actions} />
        ))}
        {readOnly ? null : (
          <button
            type="button"
            onClick={() => onAdd(purpose)}
            className="flex min-h-28 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-5 text-center text-[13px] text-muted-foreground outline-none transition-colors hover:border-primary/50 hover:bg-card hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Icon className="size-5" aria-hidden />
            <span className="font-medium">{t(purpose === "savings" ? "addSavings" : "addInvestment")}</span>
            {assets.length === 0 ? <span className="max-w-64 text-xs text-pretty">{t(purpose === "savings" ? "savingsHint" : "investmentHint")}</span> : null}
          </button>
        )}
      </div>
    </section>
  );
}

/** Payments that look like savings. Asked once each; the answer covers all like them. */
function Suggestions({ items, onPick }: { items: AssetSuggestion[]; onPick: (target: LinkTarget) => void }) {
  const t = useTranslations("savings.suggest");
  const locale = useLocale() as Locale;
  const queryClient = useQueryClient();
  const dismiss = useMutation({
    mutationFn: dismissAssetSuggestion,
    onSuccess: () => {
      toast.success(t("dismissed"));
      return queryClient.invalidateQueries({ queryKey: ["assets"] });
    },
    onError: () => toast.error(t("failed")),
  });
  return (
    <CardShell>
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
          <HelpCircle className="size-4.5" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">{t("title")}</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground text-pretty">{t("body")}</p>
        </div>
      </div>
      <ul className="mt-3 divide-y divide-border">
        {items.map((s) => {
          const Icon = ASSET_ICONS[s.type];
          return (
            <li key={s.key} className="flex flex-col gap-2.5 py-3 last:pb-0 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <Icon className="size-4.5 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">
                    <bdi>{s.description}</bdi>
                  </div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    {t("count", { count: s.count, typical: whole(s.typical, locale), total: whole(s.total, locale) })}
                  </div>
                </div>
              </div>
              <div className="flex gap-2 ps-7.5 sm:ps-0">
                <Button
                  size="sm"
                  onClick={() =>
                    onPick({
                      transactionId: s.transactionId,
                      description: s.description,
                      amount: -s.typical,
                      date: toISODay(new Date(s.lastDate)),
                      count: s.count,
                      type: s.type,
                    })
                  }
                >
                  {t("yes")}
                </Button>
                <Button size="sm" variant="ghost" disabled={dismiss.isPending} onClick={() => dismiss.mutate(s.transactionId)}>
                  {t("no")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </CardShell>
  );
}

function Empty({ readOnly, onAdd }: { readOnly: boolean; onAdd: (purpose: AssetPurpose) => void }) {
  const t = useTranslations("savings.empty");
  const points = ["notSpending", "goal", "growth"] as const;
  return (
    <CardShell className="items-center px-6 py-10 text-center md:py-14">
      <span className="flex size-14 items-center justify-center rounded-full bg-primary/12 text-primary">
        <PiggyBank className="size-7" aria-hidden />
      </span>
      <h2 className="mt-4 font-serif text-2xl">{t("title")}</h2>
      <ul className="mt-3 max-w-md space-y-1.5 text-sm text-muted-foreground text-pretty">
        {points.map((p) => (
          <li key={p}>{t(p)}</li>
        ))}
      </ul>
      {readOnly ? null : (
        <div className="mt-6 flex flex-wrap justify-center gap-2.5">
          <Button size="lg" onClick={() => onAdd("savings")}>
            <PiggyBank />
            {t("addSavings")}
          </Button>
          <Button size="lg" variant="outline" onClick={() => onAdd("investment")}>
            <TrendingUp />
            {t("addInvestment")}
          </Button>
        </div>
      )}
    </CardShell>
  );
}
