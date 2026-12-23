"use client";

import { useMemo, useSyncExternalStore } from "react";

/**
 * Small choices remembered per browser (localStorage). When storage is
 * blocked a choice holds in memory until reload.
 */

/** Same-tab writes don't fire "storage", so writers announce themselves. */
const STORED_EVENT = "spent:stored";

const memory = new Map<string, string>();

export function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

export function writeStored(key: string, value: string): void {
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
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(STORED_EVENT, onChange);
  };
}

/**
 * A remembered choice. The server render gets the fallback, then the
 * browser's value. `parse` and `fallback` must not change between renders.
 */
export function useStored<T>(key: string, parse: (raw: string) => T | null, fallback: T): T {
  const raw = useSyncExternalStore(
    subscribeStored,
    () => readStored(key),
    () => null
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (raw != null ? parse(raw) : null) ?? fallback, [raw]);
}
