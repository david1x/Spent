"use client";

import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Info } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { FieldLabel, HelpTip, type HelpTopic } from "@/components/ui/help-tip";
import { SettingCard } from "@/components/settings/section-shell";
import { getSettings, updateNotifySettings } from "@/lib/api";
import { BILL_DAY_CHOICES, NOTIFY_EVENTS, NOTIFY_HOURS, type NotifyEvent, type NotifyOptions, type NotifySettings } from "@/lib/notify-types";
import { toast } from "@/lib/toast";
import { useNotifyErrorText, useSaveNotify } from "./use-notify";

const HELP: Record<NotifyEvent, HelpTopic> = {
  billSoon: "notifyBill",
  syncFailed: "notifySync",
  bigPurchase: "notifyPurchase",
};

const clock = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

export function EventsCard({ settings }: { settings: NotifySettings }) {
  const t = useTranslations("settings.notifications.events");
  const save = useSaveNotify();
  const errorText = useNotifyErrorText();
  const { data: app } = useQuery({ queryKey: ["settings"], queryFn: getSettings });
  const change = useMutation({
    mutationFn: updateNotifySettings,
    onSuccess: save,
    onError: (err) => toast.error(errorText(err)),
  });
  // Shows the choice right away, and goes back by itself if saving fails.
  const waiting: NotifyOptions = (change.isPending && change.variables) || {};
  const events = { ...settings.events, ...waiting.events };
  const billDays = waiting.billDays ?? settings.billDays;
  const hour = waiting.hour ?? settings.hour;
  const hasChannel = settings.devices.length > 0 || settings.discord.connected;

  return (
    <SettingCard title={t("title")} description={t("description")}>
      {!hasChannel ? <Note>{t("noChannel")}</Note> : null}
      {hasChannel && app && !app.autoSyncEnabled ? (
        <Note>
          {t("noAutoSync")}{" "}
          <Link href="/settings/general" className="font-medium text-primary underline-offset-4 hover:underline">
            {t("autoSyncLink")}
          </Link>
        </Note>
      ) : null}
      <ul className="divide-y divide-border">
        {NOTIFY_EVENTS.map((e) => (
          <li key={e} className="py-4 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-sm font-medium">
                  <label htmlFor={`notify-${e}`}>{t(e)}</label>
                  <HelpTip topic={HELP[e]} />
                </div>
                <p className="text-xs text-muted-foreground">{t(`${e}Hint`)}</p>
              </div>
              <Switch
                id={`notify-${e}`}
                checked={events[e]}
                onCheckedChange={(on) => change.mutate({ events: { [e]: on } })}
              />
            </div>
            {e === "billSoon" && events.billSoon ? (
              <div className="mt-4 grid gap-4 sm:max-w-md sm:grid-cols-2">
                <div className="space-y-1.5">
                  <FieldLabel help="notifyBillDays">{t("billDays")}</FieldLabel>
                  <Select value={String(billDays)} onValueChange={(v) => v && change.mutate({ billDays: Number(v) })}>
                    <SelectTrigger className="w-full" aria-label={t("billDays")}>
                      <SelectValue>{(v: string) => t("billDaysValue", { count: Number(v) })}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {BILL_DAY_CHOICES.map((d) => (
                        <SelectItem key={d} value={String(d)}>
                          {t("billDaysValue", { count: d })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <FieldLabel help="notifyHour">{t("hour")}</FieldLabel>
                  <Select value={String(hour)} onValueChange={(v) => v && change.mutate({ hour: Number(v) })}>
                    <SelectTrigger className="w-full tabular-nums" aria-label={t("hour")}>
                      <SelectValue>{(v: string) => clock(Number(v))}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {NOTIFY_HOURS.map((h) => (
                        <SelectItem key={h} value={String(h)} className="tabular-nums">
                          {clock(h)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </SettingCard>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-4 flex items-start gap-2 rounded-lg border border-dashed bg-muted/30 px-3 py-2.5 text-sm text-muted-foreground">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
