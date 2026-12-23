"use client";

import { useAccess } from "@/components/access-provider";
import { useSyncExternalStore } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getSettings } from "@/lib/api";
import { cn } from "@/lib/utils";

const DISMISSED_KEY = "spent:ai-banner-dismissed";
const DISMISSED_EVENT = "spent:ai-banner";

function subscribe(onChange: () => void) {
  window.addEventListener(DISMISSED_EVENT, onChange);
  return () => window.removeEventListener(DISMISSED_EVENT, onChange);
}

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function dismiss() {
  try {
    localStorage.setItem(DISMISSED_KEY, "1");
  } catch {
    // Storage is off: it comes back on the next visit.
  }
  window.dispatchEvent(new Event(DISMISSED_EVENT));
}

interface AINotConnectedBannerProps {
  className?: string;
}

export function AINotConnectedBanner({ className }: AINotConnectedBannerProps) {
  const t = useTranslations("aiBanner");
  const { readOnly } = useAccess();
  const { data } = useQuery({
    queryKey: ["settings"],
    queryFn: getSettings,
    staleTime: 60_000,
  });

  const dismissed = useSyncExternalStore(subscribe, readDismissed, () => true);

  if (dismissed || readOnly || !data || data.aiProvider !== "none") return null;

  return (
    <div
      role="status"
      className={cn(
        "relative flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 pe-12 sm:flex-row sm:items-center sm:gap-4",
        className
      )}
    >
      <div
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
      >
        <Sparkles className="h-5 w-5" strokeWidth={1.75} />
      </div>

      <div className="min-w-0 flex-1">
        <div className="font-serif text-base leading-tight tracking-tight">
          {t("notConnected")}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{t("description")}</p>
      </div>

      <Button
        size="sm"
        nativeButton={false}
        className="self-start sm:self-auto"
        render={<Link href="/settings/ai">{t("connectAi")}</Link>}
      />
      <button
        type="button"
        onClick={dismiss}
        aria-label={t("dismiss")}
        title={t("dismiss")}
        className="absolute end-2.5 top-2.5 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:top-1/2 sm:-translate-y-1/2"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
