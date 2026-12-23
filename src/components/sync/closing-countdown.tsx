"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const SECONDS = 5;
const RADIUS = 10;
const LENGTH = 2 * Math.PI * RADIUS;

/** Closes a finished window by itself after five seconds, unless asked to stay. */
export function ClosingCountdown({ onDone, className }: { onDone: () => void; className?: string }) {
  const t = useTranslations("syncPreview");
  const [left, setLeft] = useState(SECONDS);
  const [staying, setStaying] = useState(false);

  useEffect(() => {
    if (staying) return;
    const timer = setTimeout(() => (left > 1 ? setLeft(left - 1) : onDone()), 1000);
    return () => clearTimeout(timer);
  }, [left, staying, onDone]);

  if (staying) return null;
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-xl bg-primary/[0.07] px-3.5 py-2.5 text-sm",
        className
      )}
    >
      <span className="relative grid size-7 shrink-0 place-items-center" aria-hidden>
        <svg viewBox="0 0 24 24" className="absolute inset-0 -rotate-90">
          <circle cx="12" cy="12" r={RADIUS} fill="none" strokeWidth="2.5" className="stroke-primary/20" />
          <circle
            cx="12"
            cy="12"
            r={RADIUS}
            fill="none"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={LENGTH}
            // One step ahead of the number, so the ring is empty as the window closes.
            strokeDashoffset={LENGTH * (1 - (left - 1) / SECONDS)}
            className="stroke-primary transition-[stroke-dashoffset] duration-1000 ease-linear"
          />
        </svg>
        <span className="text-xs font-semibold tabular-nums">{left}</span>
      </span>
      <span className="min-w-0 flex-1" role="status">
        {t("closing")}
      </span>
      <Button variant="ghost" size="sm" onClick={() => setStaying(true)}>
        {t("keepOpen")}
      </Button>
    </div>
  );
}
