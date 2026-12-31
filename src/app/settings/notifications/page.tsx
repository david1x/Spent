"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getNotifySettings } from "@/lib/api";
import { NOTIFY_QUERY } from "@/components/settings/notifications/use-notify";
import { SectionShell, SettingCard } from "@/components/settings/section-shell";
import { DevicesCard } from "@/components/settings/notifications/devices-card";
import { DiscordCard } from "@/components/settings/notifications/discord-card";
import { EventsCard } from "@/components/settings/notifications/events-card";

export default function NotificationSettingsPage() {
  const t = useTranslations("settings.notifications");
  const tCommon = useTranslations("common");
  const { data, isError } = useQuery({ queryKey: NOTIFY_QUERY, queryFn: getNotifySettings });

  return (
    <SectionShell title={t("title")} description={t("description")}>
      {data ? (
        <>
          <DevicesCard settings={data} />
          <DiscordCard settings={data} />
          <EventsCard settings={data} />
        </>
      ) : (
        <SettingCard>
          <p className="text-sm text-muted-foreground">{isError ? t("loadFailed") : tCommon("loading")}</p>
        </SettingCard>
      )}
    </SectionShell>
  );
}
