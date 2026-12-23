"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Merge } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";
import { listManualMatches, resolveManualMatch } from "@/lib/api";
import { formatCurrency } from "@/lib/formatters";
import type { ManualMatch } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { Locale } from "@/i18n/routing";
import { useManualError } from "./use-manual-error";

const SHOWN = 2;

/** Asks whether a purchase the user typed in is the one the bank reported later. */
export function ManualMatchesCard({ className }: { className?: string }) {
  const t = useTranslations("manual.matches");
  const { readOnly } = useAccess();
  const messageFor = useManualError();
  const queryClient = useQueryClient();
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const { data = [] } = useQuery({ queryKey: ["manual-matches"], queryFn: listManualMatches, enabled: !readOnly });
  if (readOnly || data.length === 0) return null;

  const resolve = async (m: ManualMatch, action: "merge" | "dismiss") => {
    setBusy(m.manual.id);
    try {
      await resolveManualMatch(m.manual.id, m.bank.id, action);
      toast.success(action === "merge" ? t("merged") : t("dismissed"));
    } catch (err) {
      toast.error(messageFor(err));
    }
    await queryClient.invalidateQueries();
    setBusy(null);
  };

  return (
    <section className={cn("rounded-2xl border border-primary/30 bg-[color-mix(in_oklab,var(--primary)_6%,var(--card))] p-4 sm:p-5", className)}>
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <Merge className="size-4.5" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">{t("title", { count: data.length })}</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground text-pretty">{t("body")}</p>
        </div>
      </div>
      <ul className="mt-3.5 space-y-2.5">
        {(showAll ? data : data.slice(0, SHOWN)).map((m) => (
          <li key={m.manual.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-border bg-card p-3.5">
            <div className="grid min-w-0 flex-1 basis-72 grid-cols-2 gap-4">
              <Side label={t("yours")} side={m.manual} />
              <Side label={t("banks")} side={m.bank} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={busy !== null} onClick={() => void resolve(m, "merge")}>
                {t("merge")}
              </Button>
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void resolve(m, "dismiss")}>
                {t("dismiss")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {data.length > SHOWN && !showAll ? (
        <Button variant="ghost" size="sm" className="mt-2" onClick={() => setShowAll(true)}>
          {t("showAll", { count: data.length })}
        </Button>
      ) : null}
    </section>
  );
}

function Side({ label, side }: { label: string; side: ManualMatch["manual"] }) {
  const locale = useLocale() as Locale;
  const day = new Date(side.date).toLocaleDateString(locale === "he" ? "he-IL" : "en-IL", { day: "numeric", month: "short" });
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="truncate text-sm font-medium">
        <bdi>{side.description}</bdi>
      </div>
      <div className="mt-0.5 truncate text-xs text-muted-foreground tabular-nums">
        <bdi>{formatCurrency(Math.abs(side.amount), "ILS", locale)}</bdi> · {day}
        {side.accountLabel ? (
          <>
            {" · "}
            <bdi>{side.accountLabel}</bdi>
          </>
        ) : null}
      </div>
    </div>
  );
}
