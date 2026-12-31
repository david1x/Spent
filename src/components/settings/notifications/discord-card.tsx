"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { CircleCheck, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { FieldLabel, HelpTip } from "@/components/ui/help-tip";
import { SettingCard } from "@/components/settings/section-shell";
import { connectDiscord, disconnectDiscord, updateNotifySettings } from "@/lib/api";
import type { NotifySettings } from "@/lib/notify-types";
import { toast } from "@/lib/toast";
import { useNotifyErrorText, useSaveNotify, useSendTest } from "./use-notify";

export function DiscordCard({ settings }: { settings: NotifySettings }) {
  const t = useTranslations("settings.notifications.discord");
  return (
    <SettingCard title={t("title")} description={t("description")}>
      {settings.discord.connected ? <Connected details={settings.discord.details} /> : <Connect />}
    </SettingCard>
  );
}

function Connect() {
  const t = useTranslations("settings.notifications.discord");
  const locale = useLocale();
  const save = useSaveNotify();
  const errorText = useNotifyErrorText();
  const [url, setUrl] = useState("");
  const connect = useMutation({
    mutationFn: () => connectDiscord(url, locale),
    onSuccess: (next) => {
      save(next);
      toast.success(t("connected"));
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        connect.mutate();
      }}
    >
      <ol className="list-decimal space-y-1 ps-5 text-sm text-muted-foreground">
        <li>{t("step1")}</li>
        <li>{t("step2")}</li>
        <li>{t("step3")}</li>
      </ol>
      <div className="mt-4 space-y-1.5">
        <FieldLabel help="notifyDiscord" htmlFor="discord-webhook">
          {t("field")}
        </FieldLabel>
        <div className="flex flex-wrap gap-2">
          <Input
            id="discord-webhook"
            dir="ltr"
            // The address works like a password, so it isn't left readable on the screen.
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://discord.com/api/webhooks/..."
            value={url}
            aria-invalid={connect.isError}
            aria-describedby={connect.isError ? "discord-webhook-error" : undefined}
            onChange={(e) => {
              setUrl(e.target.value);
              if (connect.isError) connect.reset();
            }}
            className="min-w-56 flex-1"
          />
          <Button type="submit" disabled={url.trim() === "" || connect.isPending} className="gap-1.5">
            {connect.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
            {connect.isPending ? t("connecting") : t("connect")}
          </Button>
        </div>
        {connect.isError ? (
          <p id="discord-webhook-error" role="alert" className="text-xs text-destructive">
            {errorText(connect.error)}
          </p>
        ) : null}
      </div>
    </form>
  );
}

function Connected({ details }: { details: boolean }) {
  const t = useTranslations("settings.notifications.discord");
  const save = useSaveNotify();
  const errorText = useNotifyErrorText();
  const onError = (err: unknown) => toast.error(errorText(err));
  const test = useSendTest();
  const change = useMutation({
    mutationFn: (on: boolean) => updateNotifySettings({ discordDetails: on }),
    onSuccess: save,
    onError,
  });
  const disconnect = useMutation({
    mutationFn: disconnectDiscord,
    onSuccess: (next) => {
      save(next);
      toast.success(t("disconnected"));
    },
    onError,
  });

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="flex min-w-36 flex-1 items-center gap-2 text-sm font-medium">
          <CircleCheck className="size-4 shrink-0 text-primary" aria-hidden />
          {t("on")}
        </p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={test.isPending} onClick={() => test.mutate({ discord: true })}>
            {t("test")}
          </Button>
          <Button variant="ghost" size="sm" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
            {t("disconnect")}
          </Button>
        </div>
      </div>
      <div className="mt-4 flex items-start justify-between gap-4 border-t border-border pt-4">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-sm font-medium">
            <label htmlFor="discord-details">{t("details")}</label>
            <HelpTip topic="notifyDetails" />
          </div>
          <p className="text-xs text-muted-foreground">{t("detailsHint")}</p>
        </div>
        <Switch
          id="discord-details"
          checked={change.isPending ? change.variables : details}
          onCheckedChange={(on) => change.mutate(on)}
        />
      </div>
    </>
  );
}
