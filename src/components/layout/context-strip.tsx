"use client";

import { useTranslations } from "next-intl";
import { ChevronDown, FolderKanban, Wallet } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HelpTip } from "@/components/ui/help-tip";
import { cn } from "@/lib/utils";
import { nameOf, useScopeBanks } from "./scope-picker";
import { useWorkspaces, WorkspaceMenu } from "./workspace-switcher";

/**
 * Whose numbers these are, under the page title. Below `lg` the sidebar with
 * the workspace's name is a closed drawer, and on a phone the account filter
 * is only an icon, so both say so in words here: the wrong workspace or a
 * forgotten filter makes every total look wrong.
 */
export function ContextStrip() {
  const t = useTranslations("nav");
  const tWorkspace = useTranslations("workspaceSwitcher");
  const { workspaces, active } = useWorkspaces();
  const { selected, apply } = useScopeBanks();

  // With a single workspace there is nothing to mix up.
  const showWorkspace = workspaces.length > 1 && active !== undefined;
  const filtered = selected.length > 0;
  if (!showWorkspace && !filtered) return null;

  return (
    <div
      className={cn(
        "flex min-h-8 items-center gap-2 border-t px-3 text-[12.5px] sm:px-4 md:px-6",
        showWorkspace ? "lg:hidden" : "sm:hidden",
        filtered
          ? "border-primary/20 bg-primary/10 sm:border-border/40 sm:bg-muted/40"
          : "border-border/40 bg-muted/40"
      )}
    >
      {showWorkspace ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger
              className={cn(
                "-ms-1.5 inline-flex h-8 min-w-0 items-center gap-1.5 rounded-md px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-muted",
                filtered && "max-sm:max-w-[45%] max-sm:shrink-0"
              )}
              aria-label={tWorkspace("current", { name: active.name })}
            >
              <FolderKanban className="size-3.5 shrink-0 text-primary" aria-hidden />
              <span className={cn("shrink-0 text-muted-foreground", filtered && "max-sm:hidden")}>
                {tWorkspace("workspace")}:
              </span>
              <span className="truncate font-semibold">{active.name}</span>
              <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden />
            </DropdownMenuTrigger>
            <WorkspaceMenu />
          </DropdownMenu>
          <HelpTip topic="workspaceStrip" className={cn(filtered && "max-sm:hidden")} />
        </>
      ) : null}
      {filtered ? (
        <div
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1.5 sm:hidden",
            showWorkspace && "border-s border-primary/25 ps-2"
          )}
        >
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
      ) : null}
    </div>
  );
}
