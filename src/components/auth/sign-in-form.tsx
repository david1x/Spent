"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Usb } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { finishLogin, finishLoginWithKey, startLogin, type SecondStep } from "@/lib/auth-api";
import { keysBlockedBy, touchKey, type KeyRequest } from "@/lib/webauthn";
import { CodeInput, codeReady, useAuthErrorMessage } from "./auth-fields";
import { ErrorLine } from "./enroll-flow";

type Method = "key" | "app" | "recovery";

/** Name and password, then the account's second step, if it has one: a security key, an authenticator code or a recovery code. */
export function SignInForm({ onSignedIn }: { onSignedIn: (info: { recoveryCodesLeft: number; usedRecoveryCode: boolean }) => void }) {
  const t = useTranslations("auth.signIn");
  const errorMessage = useAuthErrorMessage();
  const [pending, setPending] = useState<{ ticket: string; step: SecondStep } | null>(null);
  const [method, setMethod] = useState<Method>("app");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      const message = errorMessage(err);
      setError(message);
      // An expired ticket means starting over from the password.
      if (err instanceof Error && "code" in err && err.code === "expired") {
        setPending(null);
        setCode("");
      }
    } finally {
      setBusy(false);
    }
  };

  const recovery = method === "recovery";
  const switchTo = (next: Method) => {
    setMethod(next);
    setCode("");
    setError(null);
  };

  if (!pending) {
    return (
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!username.trim() || !password) return;
          void run(async () => {
            const res = await startLogin(username, password);
            setPassword("");
            if ("ticket" in res) {
              setMethod(res.step.key && !keysBlockedBy() ? "key" : res.step.app ? "app" : "recovery");
              setPending(res);
            } else {
              onSignedIn({ usedRecoveryCode: false, recoveryCodesLeft: 0 });
            }
          });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="signin-name" className="text-xs text-muted-foreground">{t("username")}</Label>
          <Input
            id="signin-name"
            value={username}
            autoComplete="username"
            autoCapitalize="none"
            autoFocus
            onChange={(e) => setUsername(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="signin-password" className="text-xs text-muted-foreground">{t("password")}</Label>
          <Input
            id="signin-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <ErrorLine error={error} />
        <Button type="submit" className="w-full gap-1.5" disabled={!username.trim() || !password || busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {t("continue")}
        </Button>
      </form>
    );
  }

  const { ticket, step } = pending;
  const others = (["key", "app", "recovery"] as const).filter(
    (m) => m !== method && (m === "recovery" || (m === "app" ? step.app : step.key != null && !keysBlockedBy()))
  );
  const footer = (
    <div className="flex items-start justify-between gap-3 text-xs">
      <div className="flex flex-col items-start gap-1.5">
        {others.map((m) => (
          <button
            key={m}
            type="button"
            className="text-start text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            onClick={() => switchTo(m)}
          >
            {m === "key" ? t("useKey") : m === "app" ? t("useApp") : t("useRecovery")}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="shrink-0 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        onClick={() => {
          setPending(null);
          switchTo("app");
        }}
      >
        {t("startOver")}
      </button>
    </div>
  );

  if (method === "key" && step.key) {
    return (
      <div className="space-y-4">
        <KeyStep
          request={step.key}
          busy={busy}
          error={error}
          onTouch={(request, signal) =>
            run(async () => {
              let answer;
              try {
                answer = await touchKey(request, signal);
              } catch (err) {
                // Another way was picked meanwhile; nothing went wrong.
                if (signal?.aborted) return;
                throw err;
              }
              await finishLoginWithKey(ticket, answer);
              onSignedIn({ usedRecoveryCode: false, recoveryCodesLeft: 0 });
            })
          }
        />
        {footer}
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!codeReady(code, recovery)) return;
        void run(async () => {
          const res = await finishLogin(ticket, code);
          onSignedIn(res);
        });
      }}
    >
      <p className="text-sm text-muted-foreground">{recovery ? t("recoveryHint") : t("codeHint")}</p>
      {step.keysElsewhere ? <p className="text-xs text-muted-foreground">{t("keysElsewhere")}</p> : null}
      <div className="space-y-1.5">
        <Label htmlFor="signin-code" className="text-xs text-muted-foreground">
          {recovery ? t("recoveryLabel") : t("codeLabel")}
        </Label>
        <CodeInput id="signin-code" value={code} onChange={setCode} recovery={recovery} autoFocus disabled={busy} />
      </div>
      <ErrorLine error={error} />
      <Button type="submit" className="w-full gap-1.5" disabled={!codeReady(code, recovery) || busy}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {t("signIn")}
      </Button>
      {footer}
    </form>
  );
}

/** "Touch your key". The browser's own prompt opens by itself; the button is for another try. */
function KeyStep({
  request,
  busy,
  error,
  onTouch,
}: {
  request: KeyRequest;
  busy: boolean;
  error: string | null;
  onTouch: (request: KeyRequest, signal?: AbortSignal) => Promise<void>;
}) {
  const t = useTranslations("auth.signIn");
  const ask = useRef(onTouch);
  useEffect(() => {
    ask.current = onTouch;
  });
  useEffect(() => {
    const abort = new AbortController();
    // A moment later, so a remount in between asks once.
    const timer = window.setTimeout(() => void ask.current(request, abort.signal), 150);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [request]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center gap-3 rounded-xl bg-muted/50 px-4 py-6 text-center">
        <div className="relative flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
          {busy ? <span className="absolute inset-0 animate-ping rounded-full bg-primary/10 motion-reduce:hidden" /> : null}
          <Usb className="h-6 w-6" />
        </div>
        <div className="space-y-1">
          <p className="font-medium">{t("keyTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("keyHint")}</p>
        </div>
      </div>
      <ErrorLine error={error} />
      <Button type="button" className="w-full gap-1.5" disabled={busy} onClick={() => void onTouch(request)}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {busy ? t("keyWaiting") : t("keyAgain")}
      </Button>
    </div>
  );
}
