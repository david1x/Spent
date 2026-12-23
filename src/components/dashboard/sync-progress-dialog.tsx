"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Check,
  X,
  Loader2,
  Sparkles,
  ShieldCheck,
  ExternalLink,
  Eye,
  EyeOff,
} from "lucide-react";
import { BANK_PROVIDERS } from "@/lib/types";
import { ProviderBadge } from "@/components/setup/provider-badge";
import { SyncPreviewView } from "@/components/sync/sync-preview";
import { ClosingCountdown } from "@/components/sync/closing-countdown";
import { translateProviderName } from "@/lib/i18n-data";
import { cn } from "@/lib/utils";

type RowStatus =
  | "idle"
  | "running"
  | "awaiting-otp"
  | "manual-2fa"
  | "done"
  | "error";

export interface ProviderRow {
  credentialId: number;
  provider: string;
  /** The connection's own name, for two logins at one bank. */
  label: string;
  status: RowStatus;
  added: number;
  updated: number;
  errorMessage?: string;
  syncRunId?: number;
}

interface SyncProgressDialogProps {
  open: boolean;
  rows: ProviderRow[];
  stage: string | null;
  done: boolean;
  summary: { added: number; updated: number; categorized: number } | null;
  aiWarning?: string | null;
  /** The login whose browser is being watched. */
  watching: number | null;
  onWatch: (credentialId: number | null) => void;
  onClose: () => void;
  onSubmitOtp?: (syncRunId: number, code: string) => Promise<void>;
}

const STAGE_KEYS = {
  "ollama-start": "stageOllama",
  categorizing: "stageCategorizing",
  "memory-hit": "stageMemory",
} as const;

export function SyncProgressDialog({
  open,
  rows,
  stage,
  done,
  summary,
  aiWarning,
  watching,
  onWatch,
  onClose,
  onSubmitOtp,
}: SyncProgressDialogProps) {
  const t = useTranslations("syncDialog");
  const failedCount = rows.filter((r) => r.status === "error").length;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o && done) onClose();
      }}
    >
      <DialogContent
        className={cn(
          "max-h-[92dvh] overflow-y-auto p-0 transition-[max-width] duration-200",
          watching != null ? "sm:max-w-4xl" : "sm:max-w-md"
        )}
        showCloseButton={done}
      >
        <div className="px-6 pt-6 pb-2">
          <HeroDots done={done} warning={Boolean(aiWarning) || failedCount > 0} />
          <DialogTitle className="mt-4 text-center font-serif text-2xl font-normal">
            {done
              ? failedCount > 0
                ? failedCount === rows.length
                  ? t("titleAllFailed")
                  : t("titleSomeFailed", { failed: failedCount, total: rows.length })
                : aiWarning
                  ? t("titleNoAi")
                  : t("titleDone")
              : t("titleRunning")}
          </DialogTitle>
          <DialogDescription className="mt-1 text-center text-xs">
            {done
              ? failedCount > 0
                ? failedCount === rows.length
                  ? t("hintAllFailed")
                  : t("hintSomeFailed")
                : aiWarning
                  ? t("hintNoAi")
                  : t("hintDone")
              : stage
                ? t(STAGE_KEYS[stage as keyof typeof STAGE_KEYS] ?? "stageOther")
                : t("hintRunning")}
          </DialogDescription>
        </div>

        <div className="space-y-2 px-6 pb-2">
          {rows.map((row) => (
            <ProviderRowView
              key={row.credentialId}
              row={row}
              showLabel={rows.filter((r) => r.provider === row.provider).length > 1}
              watching={watching === row.credentialId}
              onWatch={() => onWatch(watching === row.credentialId ? null : row.credentialId)}
              onSubmitOtp={onSubmitOtp}
            />
          ))}
        </div>

        {summary && (
          <div className="mx-6 mb-4 mt-2 overflow-hidden rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-around gap-3 text-center">
              <SummaryStat label={t("new")} value={summary.added} accent />
              <Divider />
              <SummaryStat label={t("updated")} value={summary.updated} />
              <Divider />
              <SummaryStat label={t("categorized")} value={summary.categorized} />
            </div>
          </div>
        )}

        {done && aiWarning && (
          <div
            className="mx-6 mb-6 flex flex-col gap-3 rounded-xl border p-4 text-sm sm:flex-row sm:items-center"
            style={{
              background:
                "color-mix(in oklab, var(--status-heads-up) 14%, var(--card))",
              borderColor:
                "color-mix(in oklab, var(--status-heads-up) 35%, var(--border))",
            }}
          >
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
              style={{
                background:
                  "color-mix(in oklab, var(--status-heads-up) 28%, var(--card))",
                color: "var(--status-heads-up-ink)",
              }}
            >
              <Sparkles className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <p className="min-w-0 flex-1 text-muted-foreground">{aiWarning}</p>
            <Button
              size="sm"
              nativeButton={false}
              className="self-start sm:self-auto"
              render={<Link href="/settings/ai">{t("connectAi")}</Link>}
            />
          </div>
        )}

        {/* A bank that failed has a reason to read, so that window waits. */}
        {done && rows.length > 0 && failedCount === 0 ? (
          <ClosingCountdown onDone={onClose} className="mx-6 mb-6" />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ProviderRowView({
  row,
  showLabel,
  watching,
  onWatch,
  onSubmitOtp,
}: {
  row: ProviderRow;
  showLabel: boolean;
  watching: boolean;
  onWatch: () => void;
  onSubmitOtp?: (syncRunId: number, code: string) => Promise<void>;
}) {
  const info = BANK_PROVIDERS.find((b) => b.id === row.provider);
  const t = useTranslations("syncDialog");
  const tBanks = useTranslations("banks");
  const bankName = translateProviderName(row.provider, info?.name ?? row.provider, tBanks);
  const label = showLabel && row.label ? `${bankName} · ${row.label}` : bankName;
  const canWatch = !["idle", "done"].includes(row.status);
  const color = info?.color ?? "#888";
  const isInteractive2fa = row.status === "awaiting-otp";

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-xl border bg-card p-3 transition-all duration-300",
        row.status === "running" &&
          "shadow-[0_0_0_1px_color-mix(in_oklab,var(--ring)_30%,transparent)]",
        isInteractive2fa &&
          "shadow-[0_0_0_1px_color-mix(in_oklab,var(--status-heads-up)_50%,transparent)]"
      )}
    >
      <div className="relative flex items-center gap-3">
        {row.status === "running" && (
          <div
            className="pointer-events-none absolute inset-0 animate-pulse opacity-60"
            style={{
              background: `linear-gradient(90deg, transparent 0%, ${color}22 50%, transparent 100%)`,
            }}
          />
        )}

        <div className="relative">
          <ProviderBadge
            color={color}
            name={label}
            domain={info?.domain}
            size={36}
            radius={10}
          />
        </div>

        <div className="relative min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{label}</div>
          <div
            className={cn(
              "text-[11px] text-muted-foreground",
              row.status === "error" ? "leading-relaxed" : "truncate"
            )}
          >
            {row.status === "idle" && t("rowWaiting")}
            {row.status === "running" && t("rowRunning")}
            {row.status === "awaiting-otp" &&
              t("rowCode")}
            {row.status === "manual-2fa" && (
              <span className="inline-flex items-center gap-1">
                <ExternalLink className="h-3 w-3" />
                {t("rowPopup")}
              </span>
            )}
            {row.status === "done" &&
              (row.added === 0 && row.updated === 0
                ? t("rowNothingNew")
                : [t("rowNew", { count: row.added }), row.updated ? t("rowUpdated", { count: row.updated }) : null]
                    .filter(Boolean)
                    .join(" · "))}
            {row.status === "error" &&
              (row.errorMessage ?? t("rowFailed"))}
          </div>
        </div>

        {canWatch || watching ? (
          <Button
            type="button"
            variant={watching ? "secondary" : "ghost"}
            size="sm"
            className="relative shrink-0 gap-1.5"
            aria-expanded={watching}
            onClick={onWatch}
          >
            {watching ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            {watching ? t("hideWatch") : row.status === "error" ? t("seeFailure") : t("watch")}
          </Button>
        ) : null}

        <div className="relative shrink-0">
          <StatusBadge status={row.status} color={color} />
        </div>
      </div>

      {isInteractive2fa && onSubmitOtp && row.syncRunId ? (
        <OtpInputArea
          syncRunId={row.syncRunId}
          onSubmit={onSubmitOtp}
        />
      ) : null}

      {watching ? <SyncPreviewView credentialId={row.credentialId} className="relative mt-3" /> : null}
    </div>
  );
}

function OtpInputArea({
  syncRunId,
  onSubmit,
}: {
  syncRunId: number;
  onSubmit: (syncRunId: number, code: string) => Promise<void>;
}) {
  const t = useTranslations("syncDialog");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(syncRunId, trimmed);
      setCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("codeError"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="relative mt-3 flex items-center gap-2 border-t border-border/60 pt-3"
    >
      <Input
        autoFocus
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
        inputMode="numeric"
        pattern="[0-9]*"
        placeholder={t("codePlaceholder")}
        className="font-mono"
        disabled={submitting}
        aria-label={t("codeLabel")}
      />
      <Button
        type="submit"
        size="sm"
        disabled={submitting || code.trim().length < 4}
      >
        {submitting ? t("codeSending") : t("codeSend")}
      </Button>
      {error && (
        <p className="absolute -bottom-5 start-0 text-[11px] text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

function StatusBadge({
  status,
  color,
}: {
  status: RowStatus;
  color: string;
}) {
  const t = useTranslations("syncDialog");
  if (status === "running") {
    return (
      <Loader2
        className="h-4 w-4 animate-spin"
        style={{ color }}
      />
    );
  }
  if (status === "awaiting-otp") {
    return (
      <div
        className="flex h-6 w-6 items-center justify-center rounded-full"
        style={{ background: "var(--status-heads-up)" }}
        aria-label={t("rowCode")}
      >
        <ShieldCheck className="h-3.5 w-3.5 text-background" strokeWidth={2.5} />
      </div>
    );
  }
  if (status === "manual-2fa") {
    return (
      <Loader2
        className="h-4 w-4 animate-spin"
        style={{ color: "var(--status-heads-up-ink)" }}
      />
    );
  }
  if (status === "done") {
    return (
      <div
        className="flex h-6 w-6 items-center justify-center rounded-full motion-safe:animate-[checkPop_350ms_cubic-bezier(0.3,1.6,0.4,1)_forwards]"
        style={{ background: "var(--status-on-track)" }}
      >
        <Check className="h-3.5 w-3.5 text-background" strokeWidth={3} />
      </div>
    );
  }
  if (status === "error") {
    return (
      <div
        className="flex h-6 w-6 items-center justify-center rounded-full"
        style={{ background: "var(--status-over)" }}
      >
        <X className="h-3.5 w-3.5 text-background" strokeWidth={3} />
      </div>
    );
  }
  return <div className="h-2 w-2 rounded-full bg-muted-foreground/30" />;
}

function HeroDots({ done, warning }: { done: boolean; warning?: boolean }) {
  return (
    <div className="flex justify-center">
      <div
        className={cn(
          "relative h-16 w-16",
          done && "motion-safe:animate-[pop_500ms_cubic-bezier(0.3,1.6,0.4,1)_forwards]"
        )}
      >
        <Dot
          x={32}
          y={42}
          r={20}
          color="var(--primary)"
          delay={0}
          done={done}
        />
        <Dot
          x={32}
          y={20}
          r={9}
          color="var(--status-heads-up)"
          delay={150}
          done={done}
        />
        <Dot
          x={48}
          y={28}
          r={7}
          color="var(--status-plenty-left)"
          delay={300}
          done={done}
        />
        {done && (
          <div
            className="absolute inset-0 flex items-center justify-center motion-safe:animate-[fadeIn_500ms_ease-out_forwards]"
            style={{ animationDelay: "200ms", opacity: 0 }}
          >
            <div
              className="flex h-9 w-9 items-center justify-center rounded-full"
              style={{
                background: warning
                  ? "var(--status-heads-up)"
                  : "var(--status-on-track)",
              }}
            >
              {warning ? (
                <Sparkles
                  className="h-5 w-5 text-background"
                  strokeWidth={2.5}
                />
              ) : (
                <Check className="h-5 w-5 text-background" strokeWidth={3} />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Dot({
  x,
  y,
  r,
  color,
  delay,
  done,
}: {
  x: number;
  y: number;
  r: number;
  color: string;
  delay: number;
  done: boolean;
}) {
  return (
    <div
      className="absolute rounded-full"
      style={{
        left: x - r,
        top: y - r,
        width: r * 2,
        height: r * 2,
        background: color,
        animation: done
          ? "none"
          : `dotPulse 1.4s ease-in-out ${delay}ms infinite`,
        opacity: done ? 0.35 : 1,
        transition: "opacity 400ms ease",
      }}
    />
  );
}

function SummaryStat({
  label,
  value,
  accent,
}: {
  label: string;
  value: number;
  accent?: boolean;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <span
        className={cn(
          "font-serif text-2xl tabular-nums",
          accent && "text-[var(--status-on-track)]",
          "motion-safe:animate-[countIn_450ms_cubic-bezier(0.3,1.6,0.4,1)_forwards]"
        )}
      >
        {value}
      </span>
      <span className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
        {label}
      </span>
    </div>
  );
}

function Divider() {
  return <span className="h-8 w-px bg-border" />;
}
