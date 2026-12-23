"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Loader2, PencilLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { SettingCard } from "@/components/settings/section-shell";
import { AccountPassword, MIN_PASSWORD, PasswordInput, useAuthErrorMessage } from "@/components/auth/auth-fields";
import { ErrorLine } from "@/components/auth/enroll-flow";
import { changePassword } from "@/lib/auth-api";
import { toast } from "@/lib/toast";

/** A new password, confirmed with the current one. */
export function PasswordCard({ viewer }: { viewer: boolean }) {
  const t = useTranslations("auth.password");
  const [open, setOpen] = useState(false);
  return (
    <SettingCard title={t("title")} description={t("hint")}>
      <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setOpen(true)}>
        <PencilLine className="h-3.5 w-3.5" />
        {t("change")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogTitle className="font-serif text-xl font-normal">{t("change")}</DialogTitle>
          <DialogDescription className="text-xs">{t("changeHint")}</DialogDescription>
          <ChangeForm viewer={viewer} onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </SettingCard>
  );
}

function ChangeForm({ viewer, onClose }: { viewer: boolean; onClose: () => void }) {
  const t = useTranslations("auth.password");
  const tEnroll = useTranslations("auth.enroll");
  const tCommon = useTranslations("common");
  const errorMessage = useAuthErrorMessage();
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const tooShort = next.length > 0 && next.length < MIN_PASSWORD;
  const mismatch = again.length > 0 && again !== next;
  const ready = current.length > 0 && next.length >= MIN_PASSWORD && again === next;
  const change = useMutation({
    mutationFn: () => changePassword(current, next),
    onSuccess: () => {
      toast.success(t("changed"));
      void queryClient.invalidateQueries({ queryKey: ["auth-sessions"] });
      onClose();
    },
  });

  return (
    <form
      className="space-y-3 pt-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !change.isPending) change.mutate();
      }}
    >
      <AccountPassword id="password-current" label={t("current")} value={current} onChange={setCurrent} autoFocus />
      <div className="space-y-1.5">
        <Label htmlFor="password-next" className="text-xs text-muted-foreground">
          {t("next")}
        </Label>
        <PasswordInput
          id="password-next"
          autoComplete="new-password"
          value={next}
          aria-invalid={tooShort}
          onChange={(e) => setNext(e.target.value)}
        />
        {tooShort ? <p className="text-[11px] text-destructive">{tEnroll("tooShort", { min: MIN_PASSWORD })}</p> : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password-again" className="text-xs text-muted-foreground">
          {t("again")}
        </Label>
        <PasswordInput
          id="password-again"
          autoComplete="new-password"
          value={again}
          aria-invalid={mismatch}
          onChange={(e) => setAgain(e.target.value)}
        />
        {mismatch ? <p className="text-[11px] text-destructive">{tEnroll("mismatch")}</p> : null}
      </div>
      <ErrorLine error={change.error ? errorMessage(change.error) : null} />
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        {viewer ? (
          t("forgotViewer")
        ) : (
          <>
            {t("forgot")}
            <code dir="ltr" className="mt-1 block w-fit rounded bg-muted px-1.5 py-1 font-mono">
              docker exec -it spent node scripts/set-password.mjs
            </code>
          </>
        )}
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          {tCommon("cancel")}
        </Button>
        <Button type="submit" className="gap-1.5" disabled={!ready || change.isPending}>
          {change.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {t("save")}
        </Button>
      </div>
    </form>
  );
}
