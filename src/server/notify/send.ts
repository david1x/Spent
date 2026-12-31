import "server-only";

import { sendDiscord } from "./discord";
import { discordDetails, listDevices, markDeviceSent, readWebhook, removeDevice, removeWebhook, vapidKeys, type PushDevice } from "./store";
import { sendPush, type PushResult } from "./web-push";
import { notifyLocale } from "./text";
import { dirFor } from "@/i18n/routing";

export interface Notice {
  title: string;
  body: string;
  /** The same news with no amounts and no names, for a place others can read. */
  brief: { title: string; body: string };
  /** Page of the app a tap opens. */
  url: string;
  /** A newer notice with the same tag takes the older one's place on the device. */
  tag: string;
}

/** News from yesterday helps no one; a phone that's off longer than this skips it. */
const TTL_SECONDS = 24 * 3600;
const RETRY_AFTER_MS = [5_000, 30_000];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withRetry<T extends string>(send: () => Promise<T>): Promise<T> {
  let result = await send();
  for (const ms of RETRY_AFTER_MS) {
    if (result !== "unreachable") break;
    await wait(ms);
    result = await send();
  }
  return result;
}

export const hasChannel = (): boolean => listDevices().length > 0 || readWebhook() !== null;

export async function pushTo(device: PushDevice, n: Omit<Notice, "brief">): Promise<PushResult> {
  const locale = notifyLocale();
  const payload = JSON.stringify({ title: n.title, body: n.body, url: n.url, tag: n.tag, lang: locale, dir: dirFor(locale) });
  const result = await sendPush(device, vapidKeys(), payload, TTL_SECONDS);
  if (result === "sent") markDeviceSent(device.id);
  if (result === "gone") removeDevice(device.id);
  return result;
}

/** Sends to every device and to Discord. True when at least one of them took it. */
export async function deliver(n: Notice): Promise<boolean> {
  const webhook = readWebhook();
  const results = await Promise.all([
    ...listDevices().map((d) => withRetry(() => pushTo(d, n))),
    ...(webhook
      ? [
          withRetry(() => sendDiscord(webhook, discordDetails() ? n : n.brief)).then((r) => {
            if (r === "gone") removeWebhook();
            return r;
          }),
        ]
      : []),
  ]);
  return results.includes("sent");
}
