"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Choices } from "@/lib/choice-keys";
import { adoptChoices } from "@/lib/choices";

const ServerChoices = createContext<Choices>({});

/**
 * Puts the saved choices in place before anything asks for data, so the first
 * request already has the right accounts and nothing flips after loading.
 * `value` is null when signed out.
 */
export function ChoicesProvider({ value, children }: { value: Choices | null; children: ReactNode }) {
  // The server renders many people's pages from one copy of the module, so only a browser keeps them there.
  useState(() => {
    if (typeof window !== "undefined" && value) adoptChoices(value);
  });
  useEffect(() => {
    if (value) adoptChoices(value);
  }, [value]);
  return <ServerChoices.Provider value={value ?? {}}>{children}</ServerChoices.Provider>;
}

/** What the page was rendered with, for the first render in the browser to match. */
export function useServerChoice(key: string): string | null {
  return useContext(ServerChoices)[key] ?? null;
}
