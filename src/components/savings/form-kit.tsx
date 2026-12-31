"use client";

import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useManualError } from "@/components/manual/use-manual-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { HelpTip, type HelpTopic } from "@/components/ui/help-tip";

/** Saves, refreshes everything (a deposit changes most totals), and closes. */
export function useAssetSave(onDone: () => void) {
  const queryClient = useQueryClient();
  const messageFor = useManualError();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      void queryClient.invalidateQueries();
      onDone();
    } catch (err) {
      setError(messageFor(err));
    }
    setBusy(false);
  };
  return { busy, error, setError, run };
}

/** A typed amount, or null when it isn't one. Empty reads as `empty`. */
export function readAmount(text: string, empty: number | null = null): number | null {
  if (text.trim() === "") return empty;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export const amountText = (n: number | null | undefined) => (n == null ? "" : String(Math.round(n * 100) / 100));

export function AssetDialogShell({
  open,
  onClose,
  title,
  hint,
  wide,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  hint?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={cn("max-h-[92dvh] overflow-y-auto", wide ? "sm:max-w-xl" : "sm:max-w-md")}>
        <DialogHeader className="pe-8">
          <DialogTitle>{title}</DialogTitle>
          {hint ? <DialogDescription>{hint}</DialogDescription> : null}
        </DialogHeader>
        {open ? children : null}
      </DialogContent>
    </Dialog>
  );
}

export function Field({
  label,
  help,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  help?: HelpTopic;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={htmlFor}>{label}</Label>
        {help ? <HelpTip topic={help} /> : null}
      </div>
      {children}
      {hint ? <p className="text-xs text-muted-foreground text-pretty">{hint}</p> : null}
    </div>
  );
}

/** A shekel amount. `big` for the one number a dialog is about. */
export function MoneyInput({
  id,
  value,
  onChange,
  label,
  big,
  autoFocus,
  placeholder = "0",
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** For screen readers, when no visible label points here. */
  label?: string;
  big?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  return (
    <label
      dir="ltr"
      className={cn(
        "flex items-center border border-input bg-background focus-within:ring-2 focus-within:ring-ring",
        big ? "h-14 gap-2 rounded-xl px-4" : "h-9 gap-1.5 rounded-lg px-3"
      )}
    >
      <span className={cn("text-muted-foreground", big ? "text-lg" : "text-sm")}>₪</span>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        step="any"
        min={0}
        autoFocus={autoFocus}
        value={value}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "w-full min-w-0 bg-transparent tabular-nums outline-none [appearance:textfield] placeholder:text-muted-foreground/50 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
          big ? "text-2xl font-semibold" : "text-sm"
        )}
      />
    </label>
  );
}

export function FormActions({
  busy,
  disabled,
  label,
  onCancel,
  start,
}: {
  busy: boolean;
  disabled?: boolean;
  label?: string;
  onCancel: () => void;
  /** Sits apart from the main buttons (delete). */
  start?: ReactNode;
}) {
  const t = useTranslations("common");
  return (
    <DialogFooter className={cn(start && "sm:justify-between")}>
      {start}
      <div className="flex flex-col-reverse gap-2 sm:flex-row">
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("cancel")}
        </Button>
        <Button type="submit" disabled={busy || disabled}>
          {busy ? t("saving") : (label ?? t("save"))}
        </Button>
      </div>
    </DialogFooter>
  );
}
