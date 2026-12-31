"use client";

import { useLocale, useTranslations } from "next-intl";
import { Check, CircleDashed, CircleHelp, Clock3, TriangleAlert, type LucideIcon } from "lucide-react";
import type { Locale } from "@/i18n/routing";
import type { BillCard, BillStatus } from "@/lib/bill-types";
import { bcpFor, parseLocalDate } from "@/components/home/home-format";
import { cn } from "@/lib/utils";

const LOOK: Record<BillStatus, { Icon: LucideIcon; className: string }> = {
  upcoming: { Icon: CircleDashed, className: "bg-primary/12 text-primary" },
  paid: { Icon: Check, className: "bg-status-on-track/15 text-foreground" },
  different: {
    Icon: TriangleAlert,
    className: "bg-[color-mix(in_oklab,var(--status-heads-up)_18%,var(--card))] text-status-heads-up-ink",
  },
  waiting: { Icon: Clock3, className: "bg-muted text-foreground" },
  unknown: { Icon: CircleHelp, className: "bg-muted text-muted-foreground" },
};

/** Which status speaks for a whole month: the one that needs a look comes first. */
const ORDER: BillStatus[] = ["different", "waiting", "upcoming", "unknown", "paid"];

export function overallStatus(cards: BillCard[]): BillStatus | null {
  // Purchases charged on the spot aren't a monthly bill, so they don't decide for it.
  const monthly = cards.filter((c) => !c.immediate);
  return ORDER.find((s) => monthly.some((c) => c.status === s)) ?? null;
}

export function StatusPill({ status, className }: { status: BillStatus; className?: string }) {
  const t = useTranslations("bills.status");
  const { Icon, className: look } = LOOK[status];
  return (
    <span
      className={cn(
        "inline-flex h-5.5 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11.5px] font-medium",
        look,
        className
      )}
    >
      <Icon className="size-3" aria-hidden />
      {t(status)}
    </span>
  );
}

/** "2 January", with the year only when it isn't this one. "2.1" where there's hardly any room. */
export function useBillDay(): (iso: string, style?: "long" | "short" | "numeric") => string {
  const locale = useLocale() as Locale;
  return (iso, style = "long") => {
    const d = parseLocalDate(iso);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString(bcpFor(locale), {
      day: "numeric",
      month: style,
      ...(sameYear || style !== "long" ? {} : { year: "numeric" }),
    });
  };
}
