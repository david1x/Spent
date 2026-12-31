import "server-only";

import crypto from "crypto";
import { getDb } from "../db";
import { deleteGlobalSetting, getGlobalSetting, setGlobalSetting } from "../db/queries/settings";
import { decrypt, encrypt } from "../lib/encryption";
import {
  BILL_DAY_CHOICES,
  NOTIFY_EVENTS,
  NOTIFY_HOURS,
  type NotifyEvent,
  type NotifyOptions,
  type NotifySettings,
} from "@/lib/notify-types";
import { createVapidKeys, type PushTarget, type VapidKeys } from "./web-push";

/** Notification settings are the owner's, one set for all workspaces. */

const VAPID_KEY = "notify_push_key";
const WEBHOOK_KEY = "notify_discord_webhook";
const DEFAULT_BILL_DAYS = 2;
const DEFAULT_HOUR = 9;

function saveSecret(name: string, value: string): void {
  const { encrypted, iv, authTag } = encrypt(value);
  setGlobalSetting(name, [encrypted, iv, authTag].map((b) => b.toString("hex")).join("."));
}

/** Null when there is none, or when the encryption key file changed since it was saved. */
function readSecret(name: string): string | null {
  const [encrypted, iv, authTag] = (getGlobalSetting(name) ?? "").split(".").map((h) => Buffer.from(h, "hex"));
  if (!encrypted || !iv || !authTag) return null;
  try {
    return decrypt({ encrypted, iv, authTag });
  } catch {
    return null;
  }
}

/** This server's push key, made on first use. */
export function vapidKeys(): VapidKeys {
  const saved = readSecret(VAPID_KEY);
  if (saved) return JSON.parse(saved) as VapidKeys;
  const keys = createVapidKeys();
  saveSecret(VAPID_KEY, JSON.stringify(keys));
  // Devices are tied to the key they signed up with, and that one is lost.
  getDb().prepare("DELETE FROM push_devices").run();
  return keys;
}

export interface PushDevice extends PushTarget {
  id: number;
}

export function listDevices(): PushDevice[] {
  return getDb().prepare("SELECT id, endpoint, p256dh, auth FROM push_devices ORDER BY id").all() as PushDevice[];
}

export function saveDevice(target: PushTarget, name: string, replaces: string | null): number {
  const db = getDb();
  return db.transaction(() => {
    if (replaces && replaces !== target.endpoint) {
      // The browser changed its address; it's the same device, under the name it had.
      const old = db.prepare("SELECT name FROM push_devices WHERE endpoint = ?").get(replaces) as { name: string } | undefined;
      if (old) name = old.name;
      db.prepare("DELETE FROM push_devices WHERE endpoint = ?").run(replaces);
    }
    return db
      .prepare(
        `INSERT INTO push_devices (endpoint, p256dh, auth, name) VALUES (?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth
         RETURNING id`
      )
      .pluck()
      .get(target.endpoint, target.p256dh, target.auth, name) as number;
  })();
}

export function removeDevice(id: number): boolean {
  return getDb().prepare("DELETE FROM push_devices WHERE id = ?").run(id).changes > 0;
}

export function markDeviceSent(id: number): void {
  getDb().prepare("UPDATE push_devices SET last_sent_at = datetime('now') WHERE id = ?").run(id);
}

export const readWebhook = (): string | null => readSecret(WEBHOOK_KEY);
export const saveWebhook = (url: string): void => saveSecret(WEBHOOK_KEY, url);
export const removeWebhook = (): void => deleteGlobalSetting(WEBHOOK_KEY);

export const eventOn = (event: NotifyEvent): boolean => getGlobalSetting(`notify_${event}`) !== "false";
export const discordDetails = (): boolean => getGlobalSetting("notify_discord_details") !== "false";

function choice(name: string, allowed: readonly number[], fallback: number): number {
  const n = Number(getGlobalSetting(name) ?? "");
  return allowed.includes(n) ? n : fallback;
}
export const billDays = (): number => choice("notify_bill_days", BILL_DAY_CHOICES, DEFAULT_BILL_DAYS);
export const notifyHour = (): number => choice("notify_hour", NOTIFY_HOURS, DEFAULT_HOUR);

export function updateNotifyOptions(o: NotifyOptions): void {
  for (const e of NOTIFY_EVENTS) {
    const on = o.events?.[e];
    if (typeof on === "boolean") setGlobalSetting(`notify_${e}`, String(on));
  }
  if (typeof o.discordDetails === "boolean") setGlobalSetting("notify_discord_details", String(o.discordDetails));
  if ((BILL_DAY_CHOICES as readonly number[]).includes(o.billDays as number)) setGlobalSetting("notify_bill_days", String(o.billDays));
  if ((NOTIFY_HOURS as readonly number[]).includes(o.hour as number)) setGlobalSetting("notify_hour", String(o.hour));
}

export function getNotifySettings(): NotifySettings {
  // First, since making a key clears devices tied to a lost one.
  const { publicKey } = vapidKeys();
  const devices = getDb()
    .prepare("SELECT id, endpoint, name, created_at AS createdAt, last_sent_at AS lastSentAt FROM push_devices ORDER BY id")
    .all() as { id: number; endpoint: string; name: string; createdAt: string; lastSentAt: string | null }[];
  return {
    publicKey,
    devices: devices.map(({ endpoint, ...d }) => ({
      ...d,
      fingerprint: crypto.createHash("sha256").update(endpoint).digest("hex"),
    })),
    discord: { connected: readWebhook() !== null, details: discordDetails() },
    events: Object.fromEntries(NOTIFY_EVENTS.map((e) => [e, eventOn(e)])) as NotifySettings["events"],
    billDays: billDays(),
    hour: notifyHour(),
  };
}

/** True for whoever comes first: the caller announces it, everyone after stays quiet. */
export function claim(key: string): boolean {
  return getDb().prepare("INSERT OR IGNORE INTO notifications_sent (key) VALUES (?)").run(key).changes > 0;
}

/** Forgets one, so it can be announced again. */
export function unclaim(key: string): void {
  getDb().prepare("DELETE FROM notifications_sent WHERE key = ?").run(key);
}

/** Forgets old ones; with a prefix, only those, after fewer days. */
export function forgetOlderThan(days: number, prefix = ""): void {
  getDb()
    .prepare("DELETE FROM notifications_sent WHERE sent_at < datetime('now', ?) AND substr(key, 1, ?) = ?")
    .run(`-${days} days`, prefix.length, prefix);
}
