"use client";

import { useMemo, useSyncExternalStore } from "react";
import { useServerChoice } from "@/components/choices-provider";
import { isSharedChoice } from "./choice-keys";
import { getChoice, setChoice, subscribeChoices } from "./choices";

/**
 * Small choices that are remembered. Those listed in `choice-keys.ts` are
 * kept on the server and follow the person to every device; the rest stay in
 * this browser (localStorage). When storage is blocked such a choice holds in
 * memory until reload.
 */

/** Same-tab writes don't fire "storage", so writers announce themselves. */
const STORED_EVENT = "spent:stored";

const memory = new Map<string, string>();

export function readStored(key: string): string | null {
  if (isSharedChoice(key)) return getChoice(key);
  try {
    return window.localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

export function writeStored(key: string, value: string): void {
  if (isSharedChoice(key)) {
    setChoice(key, value);
    return;
  }
  memory.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Kept in memory instead.
  }
  window.dispatchEvent(new Event(STORED_EVENT));
}

function subscribeStored(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(STORED_EVENT, onChange);
  const stop = subscribeChoices(onChange);
  return () => {
    stop();
    window.removeEventListener("storage", onChange);
    window.removeEventListener(STORED_EVENT, onChange);
  };
}

/**
 * A remembered choice. A shared one is right from the first render; for the
 * rest the server render gets the fallback, then the browser's value. `parse` and `fallback` must not change between renders.
 */
export function useStored<T>(key: string, parse: (raw: string) => T | null, fallback: T): T {
  const rendered = useServerChoice(key);
  const raw = useSyncExternalStore(
    subscribeStored,
    () => readStored(key),
    () => rendered
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (raw != null ? parse(raw) : null) ?? fallback, [raw]);
}
