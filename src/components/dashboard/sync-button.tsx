"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSyncErrorText } from "@/lib/sync-error-text";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { startSync, submitSyncOtp } from "@/lib/api";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import {
  SyncProgressDialog,
  type ProviderRow,
} from "./sync-progress-dialog";

interface SyncContextValue {
  syncing: boolean;
  /** Runs a full sync, or only one bank connection when `credentialId` is given. */
  start: (credentialId?: number) => void;
}

const SyncContext = createContext<SyncContextValue | null>(null);

/**
 * Owns the one in-app sync run: the SSE stream, the progress dialog, OTP
 * prompts and toasts. Lives in the app shell so the header control and the
 * failure banner's "Try again" drive the same dialog.
 */
export function SyncProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("dashboard");
  const queryClient = useQueryClient();
  const [syncing, setSyncing] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [rows, setRows] = useState<ProviderRow[]>([]);
  const [stage, setStage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [summary, setSummary] = useState<{
    added: number;
    updated: number;
    categorized: number;
  } | null>(null);
  const [aiWarning, setAiWarning] = useState<string | null>(null);
  const syncingRef = useRef(false);
  const failedRef = useRef(false);
  const [watching, setWatching] = useState<number | null>(null);
  const errorText = useSyncErrorText();

  useEffect(() => {
    if (!done || !dialogOpen) return;
    // A failure has a reason to read, and a picture being watched shouldn't vanish.
    if (aiWarning || failedRef.current || watching != null) return;
    const timer = setTimeout(() => setDialogOpen(false), 3500);
    return () => clearTimeout(timer);
  }, [done, dialogOpen, aiWarning, watching]);

  const closeDialog = useCallback(() => {
    setDialogOpen(false);
    setWatching(null);
  }, []);

  const handleSubmitOtp = useCallback(
    async (syncRunId: number, code: string) => {
      await submitSyncOtp(syncRunId, code);
    },
    []
  );

  const finish = useCallback(() => {
    syncingRef.current = false;
    setSyncing(false);
  }, []);

  const start = useCallback(
    (credentialId?: number) => {
      if (syncingRef.current) return;
      syncingRef.current = true;
      setSyncing(true);
      setRows([]);
      setStage(null);
      setDone(false);
      setSummary(null);
      setAiWarning(null);
      setDialogOpen(true);
      failedRef.current = false;
      setWatching(null);

      startSync(credentialId, (event) => {
        const credentialId = event.data.credentialId as number;
        const patch = (change: Partial<ProviderRow>) =>
          setRows((prev) => prev.map((r) => (r.credentialId === credentialId ? { ...r, ...change } : r)));

        if (event.type === "plan") {
          const logins =
            (event.data.logins as { credentialId: number; provider: string; label: string }[] | undefined) ?? [];
          setRows(logins.map((l) => ({ ...l, status: "idle", added: 0, updated: 0 })));
          if (logins.length === 0) {
            setDialogOpen(false);
            toast.info(t("nothingToSync"));
          }
        } else if (event.type === "provider-start") {
          patch({ status: "running" });
          // Someone watching follows along to the next bank.
          setWatching((w) => (w != null ? credentialId : w));
        } else if (event.type === "provider-2fa-submitted") {
          patch({ status: "running" });
        } else if (event.type === "provider-2fa-needed") {
          patch({ status: "awaiting-otp", syncRunId: event.data.syncRunId as number });
        } else if (event.type === "provider-2fa-manual") {
          patch({ status: "manual-2fa" });
        } else if (event.type === "provider-done") {
          const ok = event.data.ok as boolean;
          const errorMessage = errorText(event.data.errorMessage as string | undefined) ?? undefined;
          patch({
            status: ok ? "done" : "error",
            added: (event.data.added as number) ?? 0,
            updated: (event.data.updated as number) ?? 0,
            errorMessage,
          });
          if (!ok) failedRef.current = true;
        } else if (event.type === "stage") {
          setStage((event.data.stage as string) ?? null);
        } else if (event.type === "complete") {
          const added = (event.data.added as number) ?? 0;
          const updated = (event.data.updated as number) ?? 0;
          const categorized = (event.data.categorized as number) ?? 0;
          const warning = event.data.aiWarning as string | null;
          setSummary({ added, updated, categorized });
          setStage(null);
          setDone(true);
          finish();
          setAiWarning(warning ?? null);
          if (warning) {
            toast.warning(t("aiCategorizationIssue"), {
              description: warning,
              duration: 6000,
              closeButton: true,
            });
          }
          // A sync touches nearly every view (balances, budgets, bank health,
          // review queue), so refresh whatever is mounted.
          queryClient.invalidateQueries();
        } else if (event.type === "error") {
          const message = event.data.message as string;
          finish();
          setDialogOpen(false);
          toast.error(message, {
            duration: Infinity,
            closeButton: true,
            description: t("checkDevTerminal"),
          });
          queryClient.invalidateQueries({ queryKey: ["home"] });
          queryClient.invalidateQueries({ queryKey: ["activity"] });
        }
      });
    },
    [finish, queryClient, t, errorText]
  );

  const value = useMemo<SyncContextValue>(
    () => ({ syncing, start }),
    [syncing, start]
  );

  return (
    <SyncContext.Provider value={value}>
      {children}
      <SyncProgressDialog
        open={dialogOpen}
        rows={rows}
        stage={stage}
        done={done}
        summary={summary}
        aiWarning={aiWarning}
        watching={watching}
        onWatch={setWatching}
        onClose={closeDialog}
        onSubmitOtp={handleSubmitOtp}
      />
    </SyncContext.Provider>
  );
}

/** Null outside the app shell (for example in the setup wizard). */
export function useSync(): SyncContextValue | null {
  return useContext(SyncContext);
}

/** Starts a sync once on mount when `enabled` (the `?sync=1` handoff from setup). */
export function useAutoStartSync(enabled: boolean) {
  const sync = useSync();
  const startedRef = useRef(false);
  useEffect(() => {
    if (!enabled || startedRef.current || !sync) return;
    startedRef.current = true;
    sync.start();
  }, [enabled, sync]);
}

interface SyncButtonProps {
  autoStart?: boolean;
  className?: string;
}

/** Standalone primary sync button. The header uses `SyncControl` instead. */
export function SyncButton({ autoStart = false, className }: SyncButtonProps) {
  const t = useTranslations("dashboard");
  const sync = useSync();
  useAutoStartSync(autoStart);
  const syncing = sync?.syncing ?? false;

  return (
    <Button
      size="sm"
      onClick={() => sync?.start()}
      disabled={syncing || !sync}
      className={className ?? "gap-1.5"}
    >
      <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
      {syncing ? t("syncing") : t("syncAndCategorize")}
    </Button>
  );
}
