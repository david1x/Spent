"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { CircleHelp } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type en from "@/i18n/messages/en.json";

/** What there is to explain: the keys of "help" in the message files. */
export type HelpTopic = Exclude<keyof (typeof en)["help"], "label">;

/**
 * The question mark next to a field: what it means, in the current language.
 * Opens on hover with a mouse and on tap with a finger, where a plain
 * tooltip never shows.
 */
export function HelpTip({ topic, className }: { topic: HelpTopic; className?: string }) {
  const t = useTranslations("help");
  return (
    <Popover>
      <PopoverTrigger
        type="button"
        openOnHover
        delay={150}
        aria-label={t("label")}
        // It often sits inside a link or a clickable row, which it shouldn't trigger.
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        className={cn(
          "relative inline-flex size-4 shrink-0 items-center justify-center rounded-full align-middle text-muted-foreground/70 outline-none transition-colors after:absolute after:-inset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-popup-open:text-foreground",
          className
        )}
      >
        <CircleHelp className="size-3.5" aria-hidden />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="center"
        className="w-fit max-w-[min(18rem,calc(100vw-2rem))] text-[13px] font-normal normal-case leading-relaxed tracking-normal text-pretty"
      >
        {t(topic)}
      </PopoverContent>
    </Popover>
  );
}

/** A field's name with its question mark. */
export function FieldLabel({
  help,
  htmlFor,
  children,
  className,
}: {
  help: HelpTopic;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-1.5 text-xs font-medium text-foreground/80", className)}>
      {htmlFor ? <label htmlFor={htmlFor}>{children}</label> : <span>{children}</span>}
      <HelpTip topic={help} />
    </div>
  );
}
