"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Check, Wallet } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ProviderBadge } from "@/components/setup/provider-badge";
import { listIntegrations } from "@/lib/api";
import { BANK_PROVIDERS } from "@/lib/types";
import { setScope, useScope } from "@/lib/scope-store";
import { cn } from "@/lib/utils";

/** The banks a filter can pick from, and what is picked now. */
function useScopeBanks() {
  const queryClient = useQueryClient();
  const scope = useScope();
  const { data: integrations } = useQuery({ queryKey: ["integrations"], queryFn: listIntegrations });
  const banks = (integrations ?? [])
    .map((i) => ({ integration: i, info: BANK_PROVIDERS.find((p) => p.id === i.provider) }))
    .filter((b) => b.info?.kind === "bank" && !b.integration.isAsset);
  const apply = (next: number[]) => {
    setScope(next);
    void queryClient.invalidateQueries();
  };
  return { banks, scope, selected: banks.filter((b) => scope.includes(b.integration.id)), apply };
}

type ScopeBank = ReturnType<typeof useScopeBanks>["banks"][number];

const nameOf = (b: ScopeBank) =>
  b.integration.label && b.integration.label !== b.info?.name ? b.integration.label : (b.info?.name ?? b.integration.provider);

/**
 * On a phone the picker is only an icon, so a filter that's on says so in
 * words: a forgotten one makes every total look wrong.
 */
export function ScopeStrip() {
  const t = useTranslations("nav");
  const { selected, apply } = useScopeBanks();
  if (selected.length === 0) return null;
  return (
    <div className="flex items-center gap-2 border-t border-primary/20 bg-primary/10 px-3 py-1 text-[12.5px] sm:hidden">
      <Wallet className="size-3.5 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{t("scopeOnly", { banks: selected.map(nameOf).join(", ") })}</span>
      <button
        type="button"
        onClick={() => apply([])}
        className="-me-1.5 shrink-0 rounded-md px-1.5 py-1 font-semibold text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t("scopeShowAll")}
      </button>
    </div>
  );
}

/**
 * Header picker for the budget scope: all accounts, or one or more bank
 * bundles (a bank plus the cards linked to it as "Paid from"). Every total in
 * the app follows it; see src/server/lib/scope.ts.
 */
export function ScopePicker() {
  const t = useTranslations("nav");
  const { banks, scope, selected, apply } = useScopeBanks();
  // A scope only makes sense once there's at least one bank to bundle cards under.
  if (banks.length === 0) return null;

  const label =
    selected.length === 0
      ? t("scopeAll")
      : selected.length === 1
        ? nameOf(selected[0])
        : t("scopeCount", { count: selected.length });

  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          "inline-flex h-8 max-w-[11rem] items-center gap-1.5 rounded-lg border px-2.5 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-ring",
          selected.length > 0
            ? "border-primary/40 bg-primary/10 font-medium text-foreground"
            : "border-transparent text-muted-foreground hover:text-foreground"
        )}
        aria-label={t("scopeLabel", { scope: label })}
      >
        <Wallet className={cn("size-4 shrink-0", selected.length > 0 && "text-primary")} aria-hidden />
        <span className="truncate max-sm:sr-only">{label}</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-1.5">
        <div className="px-2 pt-1.5 pb-2 text-xs text-muted-foreground">{t("scopeHint")}</div>
        <button
          type="button"
          className="flex w-full items-center justify-between rounded-md px-2 py-2 text-sm hover:bg-muted"
          onClick={() => apply([])}
        >
          <span>{t("scopeAll")}</span>
          {selected.length === 0 ? <Check className="size-4 text-primary" aria-hidden /> : null}
        </button>
        <div className="my-1 h-px bg-border" />
        {banks.map((b) => {
          const id = b.integration.id;
          const on = scope.includes(id);
          return (
            <button
              key={id}
              type="button"
              role="menuitemcheckbox"
              aria-checked={on}
              className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-start text-sm hover:bg-muted"
              onClick={() => apply(on ? scope.filter((x) => x !== id) : [...scope, id])}
            >
              <span
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded border",
                  on ? "border-primary bg-primary text-primary-foreground" : "border-foreground/25"
                )}
                aria-hidden
              >
                {on ? <Check className="size-3" /> : null}
              </span>
              {b.info ? (
                <ProviderBadge color={b.info.color} name={nameOf(b)} domain={b.info.domain} size={18} radius={5} />
              ) : null}
              <span className="min-w-0 flex-1">
                <span className="block truncate">{nameOf(b)}</span>
                <span className="block text-[11px] text-muted-foreground">
                  {t("scopeLinkedCards", { count: b.integration.linkedCardCount })}
                </span>
              </span>
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
