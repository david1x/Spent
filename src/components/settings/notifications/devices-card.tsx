"use client";

import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { BellRing, Info, Loader2, Lock, Monitor, Smartphone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingCard } from "@/components/settings/section-shell";
import { NotifyError } from "@/lib/api";
import type { NotifySettings } from "@/lib/notify-types";
import { readPushState, turnPushOff, turnPushOn, type PushState } from "@/lib/push";
import { toast } from "@/lib/toast";
import { useNotifyErrorText, useSaveNotify, useSendTest } from "./use-notify";

const EXPLAINED = ["unsupported", "insecure", "needsInstall", "denied"] as const;
const isExplained = (s: PushState): s is (typeof EXPLAINED)[number] => (EXPLAINED as readonly string[]).includes(s);

function DeviceIcon({ name }: { name: string }) {
  const Icon = /^(Windows|Mac|Linux|ChromeOS)/.test(name) ? Monitor : Smartphone;
  return <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />;
}

export function DevicesCard({ settings }: { settings: NotifySettings }) {
  const t = useTranslations("settings.notifications.devices");
  const format = useFormatter();
  const locale = useLocale();
  const save = useSaveNotify();
  const errorText = useNotifyErrorText();
  const { devices } = settings;
  const [here, setHere] = useState<{ state: PushState; deviceId: number | null } | null>(null);

  useEffect(() => {
    let stale = false;
    readPushState(devices)
      .catch(() => ({ state: "unsupported" as const, deviceId: null }))
      .then((next) => {
        if (!stale) setHere(next);
      });
    return () => {
      stale = true;
    };
  }, [devices]);

  const turnOn = useMutation({
    mutationFn: () => turnPushOn(settings.publicKey, locale),
    onSuccess: async (next) => {
      if (next) {
        save(next);
        toast.success(t("turnedOn"));
      } else {
        toast.info(t("notAllowed"));
        setHere(await readPushState(devices));
      }
    },
    onError: (err) => toast.error(err instanceof NotifyError ? errorText(err) : t("subscribeFailed")),
  });
  const turnOff = useMutation({
    mutationFn: (id: number) => turnPushOff(id, id === here?.deviceId),
    onSuccess: (next, id) => {
      toast.success(id === here?.deviceId ? t("turnedOff") : t("removed"));
      save(next);
    },
    onError: (err) => toast.error(errorText(err)),
  });
  const test = useSendTest();

  // SQLite's UTC times.
  const day = (at: string) => format.dateTime(new Date(`${at.replace(" ", "T")}Z`), { day: "numeric", month: "long" });

  return (
    <SettingCard title={t("title")} help="notifyDevices" description={t("description")}>
      {here?.state === "off" ? (
        <Button onClick={() => turnOn.mutate()} disabled={turnOn.isPending} className="gap-1.5">
          {turnOn.isPending ? <Loader2 className="size-4 animate-spin" /> : <BellRing className="size-4" />}
          {turnOn.isPending ? t("turningOn") : t("turnOn")}
        </Button>
      ) : null}
      {here && isExplained(here.state) ? (
        <p className="flex items-start gap-2 rounded-lg border border-dashed bg-muted/30 px-3 py-2.5 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t(here.state)}</span>
        </p>
      ) : null}

      {devices.length > 0 ? (
        <ul className={here?.state === "on" ? "divide-y divide-border" : "mt-4 divide-y divide-border"}>
          {devices.map((d) => (
            <li key={d.id} className="flex items-center gap-3 py-2.5 first:pt-0">
              <DeviceIcon name={d.name} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  <bdi>{d.name}</bdi>
                  {d.id === here?.deviceId ? (
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                      {t("thisDevice")}
                    </span>
                  ) : null}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {t("added", { date: day(d.createdAt) })}
                  {d.lastSentAt ? ` · ${t("lastSent", { date: day(d.lastSentAt) })}` : null}
                </div>
              </div>
              <Button variant="outline" size="sm" disabled={test.isPending} onClick={() => test.mutate({ deviceId: d.id })}>
                {t("test")}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("remove", { name: d.name })}
                title={t("remove", { name: d.name })}
                disabled={turnOff.isPending}
                onClick={() => turnOff.mutate(d.id)}
              >
                <X className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <p className="mt-4 flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock className="mt-0.5 size-3 shrink-0" aria-hidden />
        <span>{t("private")}</span>
      </p>
    </SettingCard>
  );
}
