"use client";

import { useMemo, useSyncExternalStore } from "react";
import { useServerChoice } from "@/components/choices-provider";
import { scopeKey } from "./choice-keys";
import { getChoice, setChoice, subscribeChoices } from "./choices";
import { getActiveWorkspaceIdSync, useActiveWorkspaceId } from "./workspace-store";

/**
 * Which bank bundles the totals cover (see src/server/lib/scope.ts). Empty
 * means every account. One of the shared choices, so every device shows the
 * same totals; kept per workspace, since bank login ids belong to one.
 */

function parse(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((n): n is number => Number.isInteger(n) && n > 0) : [];
  } catch {
    return [];
  }
}

function currentRaw(): string | null {
  const workspaceId = getActiveWorkspaceIdSync();
  return workspaceId === null ? null : getChoice(scopeKey(workspaceId));
}

/** Comma-separated bank login ids for the X-Spent-Scope header, or null for all accounts. */
export function scopeHeaderValue(): string | null {
  return parse(currentRaw()).join(",") || null;
}

export function setScope(bankIds: number[]): void {
  const workspaceId = getActiveWorkspaceIdSync();
  if (workspaceId === null) return;
  const ids = [...new Set(bankIds)].sort((a, b) => a - b);
  setChoice(scopeKey(workspaceId), ids.length > 0 ? JSON.stringify(ids) : null);
}

export function useScope(): number[] {
  const rendered = useServerChoice(scopeKey(useActiveWorkspaceId() ?? 0));
  const raw = useSyncExternalStore(subscribeChoices, currentRaw, () => rendered);
  return useMemo(() => parse(raw), [raw]);
}
