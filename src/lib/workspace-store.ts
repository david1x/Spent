"use client";

import { useSyncExternalStore } from "react";
import { useServerChoice } from "@/components/choices-provider";
import { WORKSPACE_KEY } from "./choice-keys";
import { getChoice, setChoice, subscribeChoices } from "./choices";

// The workspace being looked at, one of the shared choices. The non-React
// getter lets fetchJSON add the X-Workspace-ID header.

function parse(raw: string | null): number | null {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n > 0 ? n : null;
}

export function getActiveWorkspaceIdSync(): number | null {
  return parse(getChoice(WORKSPACE_KEY));
}

export function setActiveWorkspaceId(value: number | null): void {
  setChoice(WORKSPACE_KEY, value === null ? null : String(value));
}

export function useActiveWorkspaceId(): number | null {
  const rendered = useServerChoice(WORKSPACE_KEY);
  return useSyncExternalStore(subscribeChoices, getActiveWorkspaceIdSync, () => parse(rendered));
}
