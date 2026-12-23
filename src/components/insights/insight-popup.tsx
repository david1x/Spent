"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { useAmountsHidden } from "@/components/layout/amounts-toggle";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { getInsights } from "@/lib/api";
import { markPopupShown, pickPopup, popupDueToday, setInsightPopupOn, useInsightPopupOn } from "@/lib/insight-popup";
import { insightGroup, type Insight } from "@/lib/insights-types";
import { toast } from "@/lib/toast";
import { insightText } from "./insight-format";
import { InsightBars, InsightIcon } from "./insight-visual";

/** Lets the page settle first, so the window doesn't land on a loading screen. */
const DELAY_MS = 1200;

/** One finding worth knowing, on the day's first visit. `blocked` while something else has the floor. */
export function InsightPopup({ blocked }: { blocked: boolean }) {
  useAmountsHidden();
  const t = useTranslations("insights");
  const tCat = useTranslations("categoriesSeeded");
  const locale = useLocale() as Locale;
  const router = useRouter();
  // The Insights page already shows it.
  const elsewhere = usePathname().startsWith("/insights");
  const on = useInsightPopupOn();
  const [due, setDue] = useState(false);
  const [insight, setInsight] = useState<Insight | null>(null);
  const [open, setOpen] = useState(false);
  const active = on && !blocked && !elsewhere;

  useEffect(() => {
    if (!active) return;
    const id = setTimeout(() => setDue(popupDueToday()), DELAY_MS);
    return () => clearTimeout(id);
  }, [active]);

  const { data } = useQuery({ queryKey: ["insights"], queryFn: getInsights, enabled: active && due });

  useEffect(() => {
    if (!active || !due || !data || insight) return;
    // After this render: opening belongs to the data arriving, not to drawing.
    const id = setTimeout(() => {
      const pick = pickPopup(data.feed);
      setDue(false);
      if (!pick) return;
      markPopupShown(pick);
      setInsight(pick);
      setOpen(true);
    }, 0);
    return () => clearTimeout(id);
  }, [active, due, data, insight]);

  if (!insight) return null;
  const { title, detail } = insightText(insight, t, tCat, locale);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="gap-0 p-6 sm:max-w-md">
        <InsightIcon insight={insight} large />
        <p className="mt-4 text-xs font-medium text-muted-foreground">{t(`group.${insightGroup(insight)}`)}</p>
        <DialogTitle className="mt-1 text-xl leading-snug font-semibold text-balance">{title}</DialogTitle>
        <DialogDescription className="mt-2 text-[14.5px] leading-relaxed text-pretty">{detail}</DialogDescription>
        {insight.spark ? (
          <div className="mt-5 rounded-xl bg-muted/50 p-4 pb-3">
            <InsightBars spark={insight.spark} large />
          </div>
        ) : null}
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button onClick={() => setOpen(false)}>{t("popup.ok")}</Button>
          <Button
            variant="outline"
            onClick={() => {
              setOpen(false);
              router.push("/insights");
            }}
          >
            {t("popup.all")}
          </Button>
          <button
            type="button"
            className="ms-auto rounded-sm text-xs text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              setInsightPopupOn(false);
              setOpen(false);
              toast.success(t("popup.offToast"));
            }}
          >
            {t("popup.off")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
