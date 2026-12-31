import type en from "@/i18n/messages/en.json";

/**
 * Sync failures are stored as a single `error_message` string. To show a
 * plain-language summary first and keep the technical detail one click away,
 * the summary and detail are joined with a fixed marker.
 */
const DETAIL_MARKER = "\n\nDetails: ";

export function formatSyncError(summary: string, detail: string | null): string {
  const cleanDetail = detail ? stripStackTrace(detail) : "";
  if (!cleanDetail || cleanDetail === summary) return summary;
  return `${summary}${DETAIL_MARKER}${cleanDetail}`;
}

export interface ParsedSyncError {
  summary: string;
  detail: string | null;
}

export function parseSyncError(message: string | null | undefined): ParsedSyncError | null {
  if (!message) return null;
  const markerAt = message.indexOf(DETAIL_MARKER);
  if (markerAt >= 0) {
    return {
      summary: message.slice(0, markerAt),
      detail: message.slice(markerAt + DETAIL_MARKER.length) || null,
    };
  }
  // Older rows used "Friendly sentence. (raw detail)".
  const legacy = message.match(/^([\s\S]*?[.!?])\s+\(([\s\S]+)\)\s*$/);
  if (legacy) {
    return { summary: legacy[1], detail: stripStackTrace(legacy[2]) };
  }
  return { summary: stripStackTrace(message), detail: null };
}

/** Drops "    at foo (C:\path\file.js:1:2)" frames, which leak local paths and help nobody. */
export function stripStackTrace(text: string): string {
  return text
    .split("\n")
    .filter((line) => !/^\s*at\s/.test(line))
    .join("\n")
    .trim();
}

/** Keys of "syncErrors" in the message files. */
export type SyncErrorKey = keyof (typeof en)["syncErrors"];

/**
 * Sync failures are stored in English (src/server/scrapers/index.ts writes
 * them, and old rows stay as they were), so the known ones are recognized
 * here to be shown in the user's language.
 */
const KNOWN: [RegExp, SyncErrorKey][] = [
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

export function syncErrorKey(message: string | null | undefined): SyncErrorKey | null {
  const summary = parseSyncError(message)?.summary;
  return (summary && KNOWN.find(([pattern]) => pattern.test(summary))?.[1]) || null;
}
