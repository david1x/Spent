"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronsUpDown, FolderKanban, Plus, Settings2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { listWorkspaces } from "@/lib/api";
import {
  setActiveWorkspaceId,
  useActiveWorkspaceId,
} from "@/lib/workspace-store";
import type { Workspace } from "@/lib/types";
import { useAccess } from "@/components/access-provider";

export function useSwitchWorkspace() {
  const queryClient = useQueryClient();
  return useCallback(
    (id: number) => {
      setActiveWorkspaceId(id);
      // Every cache key was scoped to the previous workspace, so wipe it all.
      // Each query refetches against the new X-Workspace-ID.
      void queryClient.invalidateQueries();
    },
    [queryClient]
  );
}

/** The workspaces this person can open, and the one being looked at. */
export function useWorkspaces() {
  const activeId = useActiveWorkspaceId();
  const { data: workspaces = [] } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: listWorkspaces,
    staleTime: 60_000,
  });
  return { workspaces, activeId, active: workspaces.find((w) => w.id === activeId) ?? workspaces[0] };
}

/**
 * Bootstrap: if nothing is selected (first load, cleared storage), pick the
 * lowest-id workspace as soon as the list comes back. This avoids a window
 * where requests would fall back to the server-side default and ignore the
 * header entirely. Also when the remembered one is gone: deleted, or no
 * longer shared with this viewer. It lives in the shell and not in the
 * switcher, which on a phone isn't there until the menu is opened.
 */
export function WorkspaceKeeper() {
  const switchWorkspace = useSwitchWorkspace();
  const { workspaces, activeId } = useWorkspaces();
  useEffect(() => {
    if (workspaces.length === 0) return;
    if (activeId == null || !workspaces.some((w) => w.id === activeId)) {
      switchWorkspace(workspaces[0].id);
    }
  }, [activeId, workspaces, switchWorkspace]);
  return null;
}

/** What opens from a workspace's name: the others, and where to manage them. */
export function WorkspaceMenu() {
  const router = useRouter();
  const t = useTranslations("workspaceSwitcher");
  const switchWorkspace = useSwitchWorkspace();
  const { readOnly } = useAccess();
  const { workspaces, active } = useWorkspaces();

  return (
    <DropdownMenuContent
      align="start"
      side="bottom"
      sideOffset={8}
      className="min-w-[14rem]"
    >
      <div className="px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {t("workspaces")}
      </div>
      {workspaces.map((w) => (
        <DropdownMenuItem
          key={w.id}
          onClick={() => switchWorkspace(w.id)}
          className="gap-2"
        >
          <FolderKanban className="size-4 opacity-70" />
          <span className="flex-1 truncate">{w.name}</span>
          {w.id === active?.id ? (
            <Check className="size-4 text-primary" />
          ) : null}
        </DropdownMenuItem>
      ))}
      {readOnly ? null : (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => router.push("/setup?mode=new-workspace")}
            className="gap-2"
          >
            <Plus className="size-4" />
            {t("newWorkspace")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => router.push("/settings#workspace")}
            className="gap-2"
          >
            <Settings2 className="size-4" />
            {t("manageWorkspaces")}
          </DropdownMenuItem>
        </>
      )}
    </DropdownMenuContent>
  );
}

export function WorkspaceSwitcher() {
  const t = useTranslations("workspaceSwitcher");
  const { active } = useWorkspaces();

  const initial =
    (active?.name ?? "?").trim().charAt(0).toUpperCase() || "?";

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                className="border border-sidebar-border bg-card shadow-[0_1px_2px_rgb(0_0_0/0.04)] hover:bg-card/70 data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground dark:bg-sidebar-accent/60 group-data-[collapsible=icon]:border-transparent group-data-[collapsible=icon]:bg-transparent group-data-[collapsible=icon]:shadow-none"
                tooltip={active?.name ?? t("workspaces")}
              />
            }
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/15 font-semibold text-primary">
              {initial}
            </div>
            <div className="flex min-w-0 flex-1 flex-col text-start group-data-[collapsible=icon]:hidden">
              <span className="truncate text-sm font-medium">
                {active?.name ?? t("workspace")}
              </span>
              <span className="truncate text-[11px] text-muted-foreground">
                {t("workspace")}
              </span>
            </div>
            <ChevronsUpDown className="ms-auto size-4 shrink-0 opacity-60 group-data-[collapsible=icon]:hidden" />
          </DropdownMenuTrigger>

          <WorkspaceMenu />
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
