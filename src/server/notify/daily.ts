import "server-only";

import { announceBills, logFailure } from "./events";
import { forgetOlderThan, notifyHour } from "./store";

/**
 * Looks every few minutes instead of waiting for one exact time, so a
 * computer that was asleep or a server that restarted still gets to it the
 * same day.
 */
const EVERY_MS = 10 * 60 * 1000;
/** No ringing at night: a day missed until this hour waits for the next one. */
const LAST_HOUR = 22;
const KEEP_DAYS = 200;

declare global {
  var __spentNotifyTimer: ReturnType<typeof setInterval> | undefined;
}

function hourInIsrael(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23" }).format(now));
}

async function look(): Promise<void> {
  const now = new Date();
  const hour = hourInIsrael(now);
  if (hour < notifyHour() || hour >= LAST_HOUR) return;
  forgetOlderThan(KEEP_DAYS);
  await announceBills(now);
}

export function startDailyNotices(): void {
  if (globalThis.__spentNotifyTimer) clearInterval(globalThis.__spentNotifyTimer);
  const run = () => void look().catch(logFailure);
  globalThis.__spentNotifyTimer = setInterval(run, EVERY_MS);
  globalThis.__spentNotifyTimer.unref();
  run();
}
