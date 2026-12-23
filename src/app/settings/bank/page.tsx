"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  ChevronRight,
  Plus,
  RefreshCw,
  Loader2,
  CircleCheck,
  CircleAlert,
  PauseCircle,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ProviderBadge } from "@/components/setup/provider-badge";
import { SectionShell } from "@/components/settings/section-shell";
import { BankDetailSheet, MovedInCardsSection } from "@/components/settings/bank-detail-sheet";
import { SyncPreviewButton, useSyncPreviews } from "@/components/sync/sync-preview";
import { useBankSync } from "@/components/settings/use-bank-sync";
import { ImportFileDialog } from "@/components/settings/import-file-dialog";
import { listIntegrations } from "@/lib/api";
import { BANK_PROVIDERS, MANUAL_PROVIDER } from "@/lib/types";
import { ManualAccountsSection } from "@/components/manual/manual-accounts-section";
import { translateProviderName, useFormatterLabels } from "@/lib/i18n-data";
import { formatLastSync } from "@/lib/formatters";
import type { Integration } from "@/lib/types";

interface SheetState {
  open: boolean;
  mode: "edit" | "add";
  providerId: string | null;
  credentialId: number | null;
}

export default function BankSettingsPage() {
  const t = useTranslations("settings.bank");
  const tBanks = useTranslations("banks");
  const labels = useFormatterLabels();

  const { data: all = [] } = useQuery({
    queryKey: ["integrations"],
    queryFn: listIntegrations,
  });
  // Accounts kept by hand never sync; they have their own section.
  const integrations = useMemo(() => all.filter((i) => i.provider !== MANUAL_PROVIDER), [all]);
  const { start, stateFor, anySyncing } = useBankSync();
  const previews = useSyncPreviews();
  const [sheet, setSheet] = useState<SheetState>({
    open: false,
    mode: "edit",
    providerId: null,
    credentialId: null,
  });
  const [importFor, setImportFor] = useState<Integration | null>(null);

  const lastSync = useMemo(() => {
    const stamps = integrations
      .map((i) => i.lastSyncAt)
      .filter((s): s is string => Boolean(s));
    if (stamps.length === 0) return null;
    return stamps.sort().slice(-1)[0];
  }, [integrations]);

  const availableToAdd = BANK_PROVIDERS.filter((b) => b.enabled);

  const isPaused = (provider: string) =>
    Boolean(BANK_PROVIDERS.find((b) => b.id === provider)?.syncPaused);
  const syncable = integrations.filter((i) => !isPaused(i.provider));

  const handleSyncAll = () => {
    syncable.forEach((i) => start(i.id, i.provider));
  };

  const sheetIntegration: Integration | null =
    sheet.mode === "edit" && sheet.credentialId != null
      ? integrations.find((i) => i.id === sheet.credentialId) ?? null
      : null;

  const countLabel =
    integrations.length === 1
      ? t("banksConnectedOne", { count: integrations.length })
      : t("banksConnectedOther", { count: integrations.length });

  return (
    <>
      <SectionShell title={t("title")} description={t("description")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-muted-foreground">
            {countLabel}
            {lastSync ? (
              <>
                {" · "}
                <span className="text-foreground/80">
                  {t("lastSync", { time: formatLastSync(lastSync, labels) })}
                </span>
              </>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleSyncAll}
              disabled={syncable.length === 0 || anySyncing}
              className="gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {anySyncing ? t("syncing") : t("syncAll")}
            </Button>
            {availableToAdd.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button size="sm" className="gap-1.5">
                      <Plus className="h-3.5 w-3.5" />
                      {t("addBank")}
                    </Button>
                  }
                />
                <DropdownMenuContent align="end" className="w-56">
                  {availableToAdd.map((b) => (
                    <DropdownMenuItem
                      key={b.id}
                      onClick={() =>
                        setSheet({
                          open: true,
                          mode: "add",
                          providerId: b.id,
                          credentialId: null,
                        })
                      }
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ background: b.color }}
                        />
                        {translateProviderName(b.id, b.name, tBanks)}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>

        {integrations.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
            {t.rich("noneConnectedPrompt", {
              addBankBold: (chunks) => <b>{chunks}</b>,
            })}
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border bg-card">
            <ul className="divide-y divide-border/60">
              {integrations.map((integration) => {
                const info = BANK_PROVIDERS.find(
                  (b) => b.id === integration.provider
                );
                if (!info) return null;
                const sync = stateFor(integration.id);
                const localName = translateProviderName(info.id, info.name, tBanks);
                const openSheet = () =>
                  setSheet({
                    open: true,
                    mode: "edit",
                    providerId: integration.provider,
                    credentialId: integration.id,
                  });
                const subline = integration.lastSyncAt
                  ? t("transactionsCountWithSync", {
                      count: integration.transactionCount,
                      time: formatLastSync(integration.lastSyncAt, labels),
                    })
                  : t("transactionsCountNever", {
                      count: integration.transactionCount,
                    });
                return (
                  <li
                    key={integration.id}
                    className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50"
                  >
                    <button
                      type="button"
                      onClick={openSheet}
                      aria-label={t("openDetails", {
                        name: `${integration.label} (${localName})`,
                      })}
                      className="flex min-w-0 flex-1 items-center gap-3 text-start"
                    >
                      <ProviderBadge
                        color={info.color}
                        name={localName}
                        domain={info.domain}
                        size={36}
                        radius={9}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                          {integration.label}
                          <StatusPill
                            lastSyncAt={integration.lastSyncAt}
                            syncing={sync.syncing}
                            paused={Boolean(info.syncPaused)}
                          />
                        </div>
                        <div className="mt-0.5 truncate text-xs text-muted-foreground">
                          {localName}
                          {" · "}
                          {subline}
                        </div>
                      </div>
                    </button>
                    <SyncPreviewButton preview={previews.get(integration.id)} name={integration.label || localName} />
                    {info.syncPaused ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="shrink-0 gap-1.5"
                        onClick={() => setImportFor(integration)}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        {t("importShort")}
                      </Button>
                    ) : (
                      <SyncShortButton
                        syncing={sync.syncing}
                        stage={sync.stage}
                        onClick={() => start(integration.id, integration.provider)}
                      />
                    )}
                    <button
                      type="button"
                      onClick={openSheet}
                      aria-label={t("openDetails", {
                        name: `${integration.label} (${localName})`,
                      })}
                      className="-me-1 shrink-0 rounded-md p-1 text-muted-foreground/60 hover:bg-muted hover:text-foreground"
                    >
                      <ChevronRight className="h-4 w-4 rtl:rotate-180" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <MovedInCardsSection />
        <ManualAccountsSection />
      </SectionShell>

      <BankDetailSheet
        open={sheet.open}
        mode={sheet.mode}
        providerId={sheet.providerId}
        credentialId={sheet.credentialId}
        connected={sheetIntegration}
        onClose={() => setSheet((s) => ({ ...s, open: false }))}
      />
      {importFor ? (
        <ImportFileDialog
          open
          onOpenChange={(o) => {
            if (!o) setImportFor(null);
          }}
          credentialId={importFor.id}
          connectionLabel={importFor.label}
        />
      ) : null}
    </>
  );
}

function StatusPill({
  lastSyncAt,
  syncing,
  paused,
}: {
  lastSyncAt: string | null;
  syncing: boolean;
  paused: boolean;
}) {
  const t = useTranslations("settings.bank");
  if (paused) {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
        <PauseCircle className="h-3 w-3" /> {t("statusPaused")}
      </span>
    );
  }
  if (syncing) {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" /> {t("statusSyncing")}
      </span>
    );
  }
  if (!lastSyncAt) {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-status-heads-up/15 px-1.5 py-0.5 text-[10px] text-status-heads-up-ink">
        <CircleAlert className="h-3 w-3" /> {t("statusNeverSynced")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
      <CircleCheck className="h-3 w-3" /> {t("statusConnected")}
    </span>
  );
}

function SyncShortButton({
  syncing,
  stage,
  onClick,
}: {
  syncing: boolean;
  stage: string;
  onClick: () => void;
}) {
  const t = useTranslations("settings.bank");
  if (syncing) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span className="hidden sm:inline">{stage || t("syncing")}</span>
      </span>
    );
  }
  return (
    <Button
      variant="ghost"
      size="sm"
      className="shrink-0 gap-1.5"
      onClick={onClick}
    >
      <RefreshCw className="h-3.5 w-3.5" />
      {t("syncShort")}
    </Button>
  );
}
