"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { Eye, Lock, MonitorOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useAccess } from "@/components/access-provider";
import { getSyncPreview, listSyncPreviews } from "@/lib/api";
import { cn } from "@/lib/utils";
import { ClosingCountdown } from "./closing-countdown";
import type { SyncPreview, SyncPreviewStep, SyncPreviewSummary } from "@/lib/types";

/** Between pictures, so a busy page doesn't turn into a video call. */
const FRAME_GAP_MS = 250;
const IDLE_MS = 2_500;

/** Follows one login's sync while mounted. Asking is what makes the server take pictures. */
function useSyncPreview(credentialId: number): SyncPreview | null | undefined {
  const [preview, setPreview] = useState<SyncPreview | null | undefined>(undefined);
  useEffect(() => {
    const stop = new AbortController();
    (async () => {
      let after = 0;
      while (!stop.signal.aborted) {
        const next = await getSyncPreview(credentialId, after, stop.signal).catch(() => undefined);
        if (stop.signal.aborted) return;
        // Gone or unreachable: keep the last picture on screen.
        if (next) setPreview(next);
        else if (next === null) setPreview((p) => p ?? null);
        after = next?.version ?? 0;
        await new Promise((r) => setTimeout(r, next?.status === "running" ? FRAME_GAP_MS : IDLE_MS));
      }
    })();
    return () => stop.abort();
  }, [credentialId]);
  return preview;
}

const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function useStepText() {
  const t = useTranslations("syncPreview");
  return (step: SyncPreviewStep) => {
    if (step.code === "foundElsewhere" || step.code === "foundInFrame") {
      return t(`steps.${step.code}`, { what: t(`roles.${step.detail ?? "link"}` as "roles.link") });
    }
    return t(`steps.${step.code}`);
  };
}

/** The sync's browser as it looks now, with what it did so far beside it. */
export function SyncPreviewView({
  credentialId,
  className,
  onSucceeded,
}: {
  credentialId: number;
  className?: string;
  /** The sync being watched ended well. */
  onSucceeded?: () => void;
}) {
  const t = useTranslations("syncPreview");
  const preview = useSyncPreview(credentialId);
  const stepText = useStepText();
  const listRef = useRef<HTMLOListElement>(null);
  const count = preview?.steps.length ?? 0;
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [count]);

  const running = preview?.status === "running";
  const status = preview?.status;
  const sawItRun = useRef(false);
  useEffect(() => {
    if (status === "running") sawItRun.current = true;
    else if (status === "ok" && sawItRun.current) onSucceeded?.();
  }, [status, onSucceeded]);
  const noBrowser = preview?.steps.some((s) => s.code === "noBrowser");

  return (
    <div className={cn("overflow-hidden rounded-xl border border-border bg-muted/40", className)}>
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2 text-xs text-muted-foreground">
        <span
          aria-hidden
          className={cn(
            "size-2 shrink-0 rounded-full",
            running ? "animate-pulse bg-status-over" : preview?.status === "failed" ? "bg-status-heads-up" : "bg-muted-foreground/40"
          )}
        />
        <span className="font-medium text-foreground">
          {running ? t("live") : preview?.status === "failed" ? t("lastPicture") : preview?.status === "ok" ? t("ended") : t("title")}
        </span>
        <span className="ms-auto inline-flex items-center gap-1">
          <Lock aria-hidden className="size-3" />
          {t("private")}
        </span>
      </div>

      <div className="grid md:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="flex min-h-40 items-center justify-center bg-muted md:min-h-72">
          {preview?.image ? (
            // A live frame from memory; nothing for next/image to optimize.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={preview.image}
              alt={t("imageAlt", { name: preview.label })}
              className="max-h-[52vh] w-full object-contain"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 px-6 py-8 text-center text-xs text-muted-foreground">
              <MonitorOff aria-hidden className="size-5" strokeWidth={1.5} />
              {noBrowser ? t("noBrowser") : running || preview === undefined ? t("waiting") : t("nothing")}
            </div>
          )}
        </div>

        <ol
          ref={listRef}
          aria-label={t("stepsLabel")}
          className="max-h-32 space-y-2 overflow-y-auto border-t border-border/60 p-3 text-xs md:max-h-[52vh] md:border-s md:border-t-0"
        >
          {(preview?.steps ?? []).map((step, i, all) => (
            <li
              key={`${step.at}-${i}`}
              className={cn(
                "grid grid-cols-[auto_minmax(0,1fr)] gap-x-2",
                i === all.length - 1 ? "text-foreground" : "text-muted-foreground",
                step.code === "failed" || step.code === "signInFailed" ? "font-medium text-status-heads-up-ink" : null
              )}
            >
              <span className="tabular-nums opacity-70">{clock(step.at)}</span>
              <span className="min-w-0">
                {stepText(step)}
                {step.code === "page" && step.detail ? (
                  <span dir="ltr" className="block truncate text-start font-mono text-[10.5px] opacity-80" title={step.detail}>
                    {step.detail}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export function SyncPreviewDialog({
  credentialId,
  name,
  onClose,
}: {
  credentialId: number | null;
  name: string;
  onClose: () => void;
}) {
  const t = useTranslations("syncPreview");
  // Which login's sync finished while this was open; a failure's last picture stays to be read.
  const [finished, setFinished] = useState<number | null>(null);
  const close = useCallback(() => {
    setFinished(null);
    onClose();
  }, [onClose]);
  const succeeded = useCallback(() => setFinished(credentialId), [credentialId]);
  return (
    <Dialog open={credentialId != null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <div className="pe-8">
          <DialogTitle>{t("dialogTitle", { name })}</DialogTitle>
          <DialogDescription className="mt-1 text-xs">{t("dialogHint")}</DialogDescription>
        </div>
        {credentialId != null ? <SyncPreviewView credentialId={credentialId} onSucceeded={succeeded} /> : null}
        {credentialId != null && finished === credentialId ? <ClosingCountdown onDone={close} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** Syncs that can be watched, by login. Covers scheduled ones too, which have no dialog. */
export function useSyncPreviews(): Map<number, SyncPreviewSummary> {
  const { readOnly } = useAccess();
  const { data } = useQuery({
    queryKey: ["sync-previews"],
    queryFn: listSyncPreviews,
    enabled: !readOnly,
    refetchInterval: 4_000,
  });
  return new Map((data ?? []).map((p) => [p.credentialId, p]));
}

/** "Watch" while a sync runs, "See where it stopped" after one failed. */
export function SyncPreviewButton({
  preview,
  name,
  className,
}: {
  preview: SyncPreviewSummary | undefined;
  name: string;
  className?: string;
}) {
  const t = useTranslations("syncPreview");
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  if (!open && (!preview || preview.status === "ok")) return null;
  const failed = preview?.status === "failed";
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className={cn("shrink-0 gap-1.5", className)}
        aria-label={failed ? t("seeFailureOf", { name }) : t("watchOf", { name })}
        onClick={() => setOpen(true)}
      >
        <Eye className="size-3.5" />
        <span className="hidden sm:inline">{failed ? t("seeFailure") : t("watch")}</span>
      </Button>
      <SyncPreviewDialog
        credentialId={open ? (preview?.credentialId ?? null) : null}
        name={name}
        onClose={close}
      />
    </>
  );
}
