"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AccountPassword, useAuthErrorMessage } from "./auth-fields";
import { ErrorLine } from "./enroll-flow";

/** Confirms a change to the account with its password. */
export function ConfirmForm({
  id,
  submitLabel,
  destructive = false,
  onConfirm,
  onCancel,
}: {
  id: string;
  submitLabel: string;
  destructive?: boolean;
  onConfirm: (password: string) => Promise<void>;
  onCancel: () => void;
}) {
  const tCommon = useTranslations("common");
  const errorMessage = useAuthErrorMessage();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(password);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (password && !busy) void submit();
      }}
    >
      <AccountPassword id={`${id}-password`} value={password} onChange={setPassword} autoFocus />
      <ErrorLine error={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {tCommon("cancel")}
        </Button>
        <Button
          type="submit"
          variant={destructive ? "destructive" : "default"}
          className="gap-1.5"
          disabled={!password || busy}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
