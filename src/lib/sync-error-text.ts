"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { parseSyncError } from "./sync-error";

/**
 * Sync failures are stored in English (src/server/scrapers/index.ts writes
 * them, and old rows stay as they were), so the known ones are recognized
 * here and shown in the app's language. Anything else shows as it is.
 */
const KNOWN: [RegExp, string][] = [
  [/^The credentials were rejected/, "wrongCredentials"],
  [/asking you to change your password/, "changePassword"],
  [/account is blocked/, "blocked"],
  [/bot protection/, "botProtection"],
  [/^Isracard rejected your ID/, "isracardId"],
  [/empty response/, "emptyResponse"],
  [/^Couldn't find the .* on the bank's page/, "loginChanged"],
  [/^Something Spent needs wasn't on/, "pageChanged"],
  [/^Network error/, "network"],
  [/took too long to respond|^The scrape timed out/, "timeout"],
  [/site reloaded in the middle/, "reloaded"],
  [/browser window closed before/, "windowClosed"],
  [/server has no screen/, "noScreen"],
  [/^This account is asking for 2FA/, "needsCode"],
  [/^The (sync|scraper) (stopped|failed) unexpectedly/, "unexpected"],
];

export function useSyncErrorText(): (message: string | null | undefined) => string | null {
  const t = useTranslations("syncErrors");
  return useCallback(
    (message) => {
      const summary = parseSyncError(message)?.summary;
      if (!summary) return null;
      const known = KNOWN.find(([pattern]) => pattern.test(summary));
      return known ? t(known[1] as Parameters<typeof t>[0]) : summary;
    },
    [t]
  );
}
