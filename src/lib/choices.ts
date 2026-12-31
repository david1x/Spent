"use client";

import { isScopeKey, isSharedChoice, type Choices } from "./choice-keys";

/**
 * The shared choices as this page sees them. They arrive with the page (see
 * ChoicesProvider), a change shows at once and is saved behind it, and
 * LiveData brings in what another device changed.
 */

let current: Choices = {};
let ready = false;
/** Changed here and not saved yet. The server's copy of these is older. */
const unsaved = new Map<string, string | null>();
let saving: Promise<void> | null = null;
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

export function subscribeChoices(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getChoice(key: string): string | null {
  return current[key] ?? null;
}

/** Takes the server's copy. True when something on this page is now different. */
export function adoptChoices(fromServer: Choices): boolean {
  const next = { ...fromServer };
  for (const [key, value] of unsaved) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  const keys = new Set([...Object.keys(current), ...Object.keys(next)]);
  const changed = [...keys].some((k) => current[k] !== next[k]);
  current = next;
  ready = true;
  if (changed) emit();
  return changed;
}

export function setChoice(key: string, value: string | null): void {
  if ((current[key] ?? null) === value) return;
  const next = { ...current };
  if (value === null) delete next[key];
  else next[key] = value;
  current = next;
  unsaved.set(key, value);
  emit();
  void saveChoices();
}

async function put(choices: Record<string, string | null>, onlyNew = false): Promise<Choices | null> {
  const res = await fetch(`/api/choices${onlyNew ? "?new=1" : ""}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ choices }),
    // A choice followed by leaving the page still gets saved.
    keepalive: true,
  });
  return res.ok ? ((await res.json()) as { choices: Choices }).choices : null;
}

/** Sends what isn't saved yet. What fails stays for the next check (see LiveData). */
export function saveChoices(): Promise<void> {
  if (!ready || unsaved.size === 0) return Promise.resolve();
  saving ??= (async () => {
    try {
      while (unsaved.size > 0) {
        const sent = new Map(unsaved);
        if (!(await put(Object.fromEntries(sent)))) break;
        // One changed again meanwhile still has its newer value to send.
        for (const [key, value] of sent) if (unsaved.get(key) === value) unsaved.delete(key);
      }
    } catch {
      // Offline or restarting.
    } finally {
      saving = null;
    }
  })();
  return saving;
}

export async function refreshChoices(): Promise<boolean> {
  await saveChoices();
  const res = await fetch("/api/choices", { cache: "no-store" });
  if (!res.ok) return false;
  return adoptChoices(((await res.json()) as { choices: Choices }).choices);
}

/**
 * Before these were shared, each browser kept its own. The first one to open
 * hands them over, and the browser's copies go. The account filter isn't
 * handed over: a forgotten one would spread to every device. True when
 * something on this page is now different.
 */
export async function handOverStored(): Promise<boolean> {
  if (!ready) return false;
  let changed = false;
  const old: Choices = {};
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      const value = key ? window.localStorage.getItem(key) : null;
      if (key && value !== null && (isSharedChoice(key) || key === "spent:scope:default")) old[key] = value;
    }
    const keys = Object.keys(old);
    if (keys.length === 0) return false;
    const worthKeeping = Object.fromEntries(
      Object.entries(old).filter(([k]) => isSharedChoice(k) && !isScopeKey(k))
    );
    if (Object.keys(worthKeeping).length > 0) {
      const saved = await put(worthKeeping, true);
      if (!saved) return false;
      changed = adoptChoices(saved);
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {
    // Blocked storage has nothing to hand over; offline tries again next time.
  }
  return changed;
}
