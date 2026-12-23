"use client";

import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "@/lib/toast";
import { FormError } from "@/components/manual/manual-account-dialog";
import { useManualError } from "@/components/manual/use-manual-error";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { setAccountBalance } from "@/lib/api";

export interface BalanceTarget {
  credentialId: number;
  accountNumber?: string;
  name: string;
  /** What's there now, to start from. */
  balance?: number;
}

/** Types in what an account holds now, for one whose balance the bank doesn't report. */
export function SetBalanceDialog({ target, onClose }: { target: BalanceTarget | null; onClose: () => void }) {
  const t = useTranslations("home.cash");
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        {target ? (
          <>
            <DialogHeader className="pe-8">
              <DialogTitle>{t("setBalanceTitle", { account: target.name })}</DialogTitle>
              <DialogDescription>{t("setBalanceHint")}</DialogDescription>
            </DialogHeader>
            <BalanceForm key={`${target.credentialId}:${target.accountNumber}`} target={target} onClose={onClose} />
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function BalanceForm({ target, onClose }: { target: BalanceTarget; onClose: () => void }) {
  const t = useTranslations("home.cash");
  const tManual = useTranslations("manual");
  const messageFor = useManualError();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(target.balance != null ? String(Math.round(target.balance * 100) / 100) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = Number(draft);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (draft.trim() === "" || !Number.isFinite(value)) {
      setError(tManual("errors.invalidBalance"));
      return;
    }
    setSaving(true);
    try {
      await setAccountBalance(target.credentialId, value, target.accountNumber);
      await queryClient.invalidateQueries({ queryKey: ["home"] });
      void queryClient.invalidateQueries();
      toast.success(t("balanceSaved"));
      onClose();
    } catch (err) {
      setError(messageFor(err));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <label
        dir="ltr"
        className="flex h-14 items-center gap-2 rounded-xl border border-input bg-background px-4 focus-within:ring-2 focus-within:ring-ring"
      >
        <span className="text-lg text-muted-foreground">₪</span>
        <input
          type="number"
          inputMode="decimal"
          step="any"
          autoFocus
          value={draft}
          placeholder="0"
          aria-label={tManual("accounts.balance")}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          className="w-full min-w-0 bg-transparent text-2xl font-semibold tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
        />
      </label>
      {error ? <FormError message={error} /> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {tManual("cancel")}
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? tManual("saving") : tManual("save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
