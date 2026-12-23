"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { KeyRound, Loader2, PencilLine, Plus, Trash2, Usb } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SettingCard } from "@/components/settings/section-shell";
import { AccountPassword, useAuthErrorMessage } from "@/components/auth/auth-fields";
import { ConfirmForm } from "@/components/auth/confirm-form";
import { CodesStep, ErrorLine } from "@/components/auth/enroll-flow";
import {
  finishKeySetup,
  listSecurityKeys,
  removeSecurityKey,
  renameSecurityKey,
  startKeySetup,
  type SecurityKey,
} from "@/lib/auth-api";
import { toast } from "@/lib/toast";
import { createKey, keysBlockedBy } from "@/lib/webauthn";

const MAX_NAME = 40;

/** SQLite's datetime('now') is UTC without a zone marker. */
const sqliteDate = (value: string) => new Date(value.replace(" ", "T") + "Z");

type Stage =
  | { kind: "closed" }
  | { kind: "add" }
  | { kind: "codes"; codes: string[] }
  | { kind: "rename"; target: SecurityKey }
  | { kind: "remove"; target: SecurityKey };

/** Security keys (a YubiKey and the like): a touch instead of a code, after the password. */
export function SecurityKeysCard({ app, count }: { app: boolean; count: number }) {
  const t = useTranslations("auth.keys");
  const format = useFormatter();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["auth-keys"], queryFn: listSecurityKeys });
  const [stage, setStage] = useState<Stage>({ kind: "closed" });
  const keys = data?.keys ?? [];
  const blocked = keysBlockedBy();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["auth-keys"] });
    void queryClient.invalidateQueries({ queryKey: ["auth-status"] });
  };
  const close = () => {
    if (stage.kind === "codes") toast.success(t("added"));
    setStage({ kind: "closed" });
  };
  const last = count === 1 && !app;

  return (
    <SettingCard title={t("title")} description={t("hint")}>
      {keys.length > 0 ? (
        <ul className="mb-3 divide-y divide-border">
          {keys.map((key) => (
            <li key={key.id} className="flex items-center gap-3 py-2.5 first:pt-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Usb className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                  <bdi className="truncate">{key.name}</bdi>
                  {!key.worksHere ? (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {t("onlyOn", { host: key.host })}
                    </span>
                  ) : null}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {key.lastUsedAt
                    ? t("lastUsed", { when: format.relativeTime(sqliteDate(key.lastUsedAt), new Date()) })
                    : t("addedOn", { date: format.dateTime(sqliteDate(key.createdAt), { dateStyle: "medium" }) })}
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-foreground"
                aria-label={t("renameOf", { name: key.name })}
                onClick={() => setStage({ kind: "rename", target: key })}
              >
                <PencilLine className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-destructive"
                aria-label={t("removeOf", { name: key.name })}
                onClick={() => setStage({ kind: "remove", target: key })}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {blocked ? (
          <p className="flex min-w-0 flex-1 basis-64 items-start gap-2 text-xs text-muted-foreground">
            <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {t(`blocked_${blocked}`)}
          </p>
        ) : (
          <p className="min-w-0 flex-1 basis-64 text-xs text-muted-foreground">
            {keys.length === 0 ? t("none") : keys.length === 1 ? t("addSpare") : null}
          </p>
        )}
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          disabled={blocked != null || !data}
          onClick={() => setStage({ kind: "add" })}
        >
          <Plus className="h-3.5 w-3.5" />
          {t("add")}
        </Button>
      </div>

      <Dialog open={stage.kind !== "closed"} onOpenChange={(open) => (open ? undefined : close())}>
        <DialogContent className="max-w-md">
          <DialogTitle className="font-serif text-xl font-normal">
            {stage.kind === "rename" ? t("rename") : stage.kind === "remove" ? t("remove") : t("add")}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {stage.kind === "remove"
              ? last
                ? t("removeLastHint", { name: stage.target.name })
                : t("removeHint", { name: stage.target.name })
              : stage.kind === "rename"
                ? t("renameHint")
                : stage.kind === "codes"
                  ? t("codesHint")
                  : t("addHint")}
          </DialogDescription>
          <div className="pt-2">
            {stage.kind === "add" ? (
              <AddKey
                suggested={keys.length === 0 ? "YubiKey" : `YubiKey ${keys.length + 1}`}
                onCancel={close}
                onAdded={(codes) => {
                  refresh();
                  if (codes) {
                    setStage({ kind: "codes", codes });
                  } else {
                    toast.success(t("added"));
                    setStage({ kind: "closed" });
                  }
                }}
              />
            ) : stage.kind === "codes" ? (
              <CodesStep codes={stage.codes} onDone={close} />
            ) : stage.kind === "rename" ? (
              <RenameKey
                target={stage.target}
                onCancel={close}
                onRenamed={() => {
                  refresh();
                  close();
                }}
              />
            ) : stage.kind === "remove" ? (
              <ConfirmForm
                id="remove-key"
                app={app}
                keys={count}
                destructive
                submitLabel={t("remove")}
                onCancel={close}
                onConfirm={async (password, proof) => {
                  await removeSecurityKey(stage.target.id, password, proof ?? { code: "" });
                  toast.success(t("removed"));
                  refresh();
                  close();
                }}
              />
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </SettingCard>
  );
}

function AddKey({
  suggested,
  onAdded,
  onCancel,
}: {
  suggested: string;
  onAdded: (codes: string[] | null) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("auth.keys");
  const tAuth = useTranslations("auth.settings");
  const tCommon = useTranslations("common");
  const errorMessage = useAuthErrorMessage();
  const [name, setName] = useState(suggested);
  const [password, setPassword] = useState("");
  const add = useMutation({
    mutationFn: async () => {
      const { setupId, key } = await startKeySetup(password);
      return finishKeySetup(setupId, name.trim() || suggested, await createKey(key));
    },
    onSuccess: (res) => onAdded(res.recoveryCodes),
  });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (password && !add.isPending) add.mutate();
      }}
    >
      <AccountPassword id="key-password" value={password} onChange={setPassword} autoFocus />
      <div className="space-y-1.5">
        <Label htmlFor="key-name" className="text-xs text-muted-foreground">
          {t("name")}
        </Label>
        {/* Not a sign-in name, so password managers should leave it alone. */}
        <Input
          id="key-name"
          name="key-label"
          dir="auto"
          autoComplete="off"
          data-bwignore="true"
          data-1p-ignore="true"
          data-lpignore="true"
          maxLength={MAX_NAME}
          placeholder={suggested}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      {add.isPending ? (
        <div className="flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2.5 text-sm">
          <Usb className="h-4 w-4 shrink-0 text-primary" />
          {tAuth("keyTouchNow")}
        </div>
      ) : null}
      <ErrorLine error={add.error ? errorMessage(add.error) : null} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {tCommon("cancel")}
        </Button>
        <Button type="submit" className="gap-1.5" disabled={!password || add.isPending}>
          {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {tAuth("twoFactorContinue")}
        </Button>
      </div>
    </form>
  );
}

function RenameKey({
  target,
  onRenamed,
  onCancel,
}: {
  target: SecurityKey;
  onRenamed: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("auth.keys");
  const tCommon = useTranslations("common");
  const errorMessage = useAuthErrorMessage();
  const [name, setName] = useState(target.name);
  const rename = useMutation({ mutationFn: () => renameSecurityKey(target.id, name.trim()), onSuccess: onRenamed });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) rename.mutate();
      }}
    >
      <Input
        aria-label={t("name")}
        dir="auto"
        autoFocus
        maxLength={MAX_NAME}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <ErrorLine error={rename.error ? errorMessage(rename.error) : null} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {tCommon("cancel")}
        </Button>
        <Button type="submit" disabled={!name.trim() || rename.isPending}>
          {tCommon("save")}
        </Button>
      </div>
    </form>
  );
}
