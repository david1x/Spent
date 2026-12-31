"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { parseSyncError, syncErrorKey } from "./sync-error";

/** A stored sync failure in the app's language. One it doesn't know shows as it is. */
export function useSyncErrorText(): (message: string | null | undefined) => string | null {
  const t = useTranslations("syncErrors");
  return useCallback(
    (message) => {
      const summary = parseSyncError(message)?.summary;
      if (!summary) return null;
      const known = syncErrorKey(message);
      return known ? t(known) : summary;
    },
    [t]
  );
}
