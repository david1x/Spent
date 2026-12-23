"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Loader2, Usb } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { listSecurityKeys, proveWithKey, type Proof } from "@/lib/auth-api";
import { keysBlockedBy } from "@/lib/webauthn";
import { CodeInput, codeReady, useAuthErrorMessage } from "./auth-fields";
import { ErrorLine } from "./enroll-flow";

type Method = "key" | "app" | "recovery";

/**
 * Confirms a change to the account: the password (when asked for) and the
 * second step, with whichever of the account's ways the person picks.
 */
export function ConfirmForm({
  id,
  password: askPassword = true,
  app,
  keys,
  submitLabel,
  destructive = false,
  onConfirm,
  onCancel,
}: {
  id: string;
  password?: boolean;
  /** The account has an authenticator app. */
  app: boolean;
  /** How many security keys it has. */
  keys: number;
  submitLabel: string;
  destructive?: boolean;
  onConfirm: (password: string, proof: Proof | null) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useTranslations("auth.settings");
  const tSignIn = useTranslations("auth.signIn");
  const tCommon = useTranslations("common");
  const errorMessage = useAuthErrorMessage();
  const { data } = useQuery({ queryKey: ["auth-keys"], queryFn: listSecurityKeys, enabled: keys > 0 });
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [picked, setPicked] = useState<Method | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needed = app || keys > 0;
  const keyWorks = !keysBlockedBy() && (data?.keys.some((k) => k.worksHere) ?? false);
  const methods: Method[] = [...(keyWorks ? ["key" as const] : []), ...(app ? ["app" as const] : []), "recovery"];
  const method = picked ?? methods[0];
  const ready = (!askPassword || password) && (!needed || method === "key" || codeReady(code, method === "recovery"));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const proof = !needed ? null : method === "key" ? await proveWithKey() : { code };
      await onConfirm(password, proof);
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
        if (ready && !busy) void submit();
      }}
    >
      {askPassword ? (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-password`} className="text-xs text-muted-foreground">
            {t("password")}
          </Label>
          <Input
            id={`${id}-password`}
            type="password"
            autoComplete="current-password"
            value={password}
            autoFocus
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
      ) : null}
      {!needed ? null : method === "key" ? (
        <div className="flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2.5 text-sm">
          <Usb className="h-4 w-4 shrink-0 text-primary" />
          {busy ? t("keyTouchNow") : t("keyConfirmHint")}
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-code`} className="text-xs text-muted-foreground">
            {method === "recovery" ? tSignIn("recoveryLabel") : t("code")}
          </Label>
          <CodeInput
            key={method}
            id={`${id}-code`}
            value={code}
            onChange={setCode}
            recovery={method === "recovery"}
            autoFocus={!askPassword}
          />
        </div>
      )}
      {needed && methods.length > 1 ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {methods
            .filter((m) => m !== method)
            .map((m) => (
              <button
                key={m}
                type="button"
                className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                onClick={() => {
                  setPicked(m);
                  setCode("");
                  setError(null);
                }}
              >
                {m === "key" ? tSignIn("useKey") : m === "app" ? tSignIn("useApp") : tSignIn("useRecovery")}
              </button>
            ))}
        </div>
      ) : null}
      <ErrorLine error={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {tCommon("cancel")}
        </Button>
        <Button
          type="submit"
          variant={destructive ? "destructive" : "default"}
          className="gap-1.5"
          disabled={!ready || busy}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
