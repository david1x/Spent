"use client";

import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Banknote, Landmark, Trash2 } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { createManualAccount, deleteManualAccount, updateManualAccount } from "@/lib/api";
import { toISODay } from "@/lib/period";
import type { ManualAccount } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useManualError } from "./use-manual-error";
import { HelpTip } from "@/components/ui/help-tip";

/** Create or edit an account kept by hand: a cash wallet, or any other with a starting balance. */
export function ManualAccountDialog({
  open,
  account = null,
  onClose,
  onCreated,
}: {
  open: boolean;
  /** The account to edit; none creates a new one. */
  account?: ManualAccount | null;
  onClose: () => void;
  onCreated?: (id: number) => void;
}) {
  const t = useTranslations("manual.accounts");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader className="pe-8">
          <DialogTitle>{account ? t("editTitle") : t("createTitle")}</DialogTitle>
          <DialogDescription>{t("dialogHint")}</DialogDescription>
        </DialogHeader>
        {open ? <AccountForm key={account?.id ?? "new"} account={account} onClose={onClose} onCreated={onCreated} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function AccountForm({
  account,
  onClose,
  onCreated,
}: {
  account: ManualAccount | null;
  onClose: () => void;
  onCreated?: (id: number) => void;
}) {
  const t = useTranslations("manual.accounts");
  const tManual = useTranslations("manual");
  const tErr = useTranslations("manual.errors");
  const messageFor = useManualError();
  const queryClient = useQueryClient();
  const today = toISODay(new Date());
  const [isCash, setIsCash] = useState(account?.isCash ?? true);
  const [label, setLabel] = useState(account?.label ?? t("defaultCashName"));
  const [balance, setBalance] = useState(account ? String(account.openingBalance) : "");
  const [date, setDate] = useState(account?.openingDate ?? today);
  const [takes, setTakes] = useState(account?.takesWithdrawals ?? true);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickKind = (cash: boolean) => {
    setIsCash(cash);
    setTakes(cash);
    // Keep a name the user typed; swap only the stand-in.
    if (label === t("defaultCashName") || label === t("defaultBankName")) {
      setLabel(cash ? t("defaultCashName") : t("defaultBankName"));
    }
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      void queryClient.invalidateQueries();
      onClose();
    } catch (err) {
      setError(messageFor(err));
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // Nested in another dialog's React tree; its form must not submit too.
    e.stopPropagation();
    const openingBalance = balance.trim() === "" ? 0 : Number(balance);
    if (!Number.isFinite(openingBalance)) {
      setError(tErr("invalidBalance"));
      return;
    }
    const input = { label: label.trim(), openingBalance, openingDate: date, isCash, takesWithdrawals: isCash && takes };
    void run(async () => {
      if (account) {
        await updateManualAccount(account.id, input);
        toast.success(tManual("updated"));
      } else {
        const { id } = await createManualAccount(input);
        toast.success(t("created", { name: input.label }));
        onCreated?.(id);
      }
    });
  };

  if (confirming && account) {
    return (
      <div className="space-y-4">
        <p className="text-sm">{t("deleteConfirm", { count: account.transactionCount, name: account.label })}</p>
        {error ? <FormError message={error} /> : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
            {tManual("cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await deleteManualAccount(account.id);
                toast.success(t("deleted", { name: account.label }));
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
      <div role="radiogroup" className="grid grid-cols-2 gap-2">
        {[
          { cash: true, label: t("kindCash"), Icon: Banknote },
          { cash: false, label: t("kindBank"), Icon: Landmark },
        ].map((o) => (
          <button
            key={String(o.cash)}
            type="button"
            role="radio"
            aria-checked={isCash === o.cash}
            onClick={() => pickKind(o.cash)}
            className={cn(
              "flex items-center gap-2.5 rounded-xl border px-3.5 py-3 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
              isCash === o.cash ? "border-primary bg-primary/8 text-foreground" : "border-border text-muted-foreground hover:bg-muted"
            )}
          >
            <o.Icon className={cn("size-4.5", isCash === o.cash && "text-primary")} aria-hidden />
            {o.label}
          </button>
        ))}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="manual-account-name">{t("name")}</Label>
        <Input id="manual-account-name" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="manual-account-balance">{t("openingBalance")}</Label>
            <HelpTip topic="assetStart" />
          </div>
          <div className="flex items-center gap-1.5 rounded-md border border-input bg-background px-3 focus-within:ring-2 focus-within:ring-ring" dir="ltr">
            <span className="text-sm text-muted-foreground">₪</span>
            <input
              id="manual-account-balance"
              type="number"
              inputMode="decimal"
              step="any"
              autoFocus={!account}
              value={balance}
              placeholder="0"
              onChange={(e) => setBalance(e.target.value)}
              className="h-9 w-full min-w-0 bg-transparent text-sm tabular-nums outline-none"
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="manual-account-date">{t("openingDate")}</Label>
            <HelpTip topic="assetStartDate" />
          </div>
          <Input id="manual-account-date" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">{t("openingDateHint")}</p>

      {isCash ? (
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/40 px-3.5 py-3">
          <Switch className="mt-0.5" checked={takes} onCheckedChange={setTakes} />
          <span>
            <span className="block text-sm font-medium">{t("takesWithdrawals")}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">{t("takesWithdrawalsHint")}</span>
          </span>
        </label>
      ) : null}

      {error ? <FormError message={error} /> : null}

      <DialogFooter className="sm:justify-between">
        {account ? (
          <Button type="button" variant="ghost" className="text-destructive" disabled={busy} onClick={() => setConfirming(true)}>
            <Trash2 />
            {t("delete")}
          </Button>
        ) : (
          <span className="hidden sm:block" />
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={onClose}>
            {tManual("cancel")}
          </Button>
          <Button type="submit" disabled={busy || label.trim() === ""}>
            {busy ? tManual("saving") : tManual("save")}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

export function FormError({ message }: { message: string }) {
  return (
    <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
      {message}
    </p>
  );
}
