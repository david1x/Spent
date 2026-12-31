"use client";

import { removeNotifyDevice, saveNotifyDevice } from "./api";
import type { NotifySettings } from "./notify-types";

/** Notifications of this browser: whether it can show them, and turning them on and off. */

export type PushState =
  | "unsupported"
  /** Browsers only allow notifications over https (or on the computer itself). */
  | "insecure"
  /** iPhone and iPad allow them only to an app added to the home screen. */
  | "needsInstall"
  | "denied"
  | "off"
  | "on";

function isAppleMobile(): boolean {
  // An iPad calls itself a Mac; the touch screen gives it away.
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

async function subscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

async function fingerprint(endpoint: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** This browser's state, and which device of the list it is. */
export async function readPushState(devices: NotifySettings["devices"]): Promise<{ state: PushState; deviceId: number | null }> {
  const only = (state: PushState) => ({ state, deviceId: null });
  if (!window.isSecureContext) return only("insecure");
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    const installed = window.matchMedia("(display-mode: standalone)").matches;
    return only(isAppleMobile() && !installed ? "needsInstall" : "unsupported");
  }
  if (Notification.permission === "denied") return only("denied");
  const current = await subscription();
  if (!current || Notification.permission !== "granted") return only("off");
  const mine = await fingerprint(current.endpoint);
  const device = devices.find((d) => d.fingerprint === mine);
  return device ? { state: "on", deviceId: device.id } : only("off");
}

function deviceName(): string {
  const ua = navigator.userAgent;
  const pick = (from: [RegExp, string][]) => from.find(([re]) => re.test(ua))?.[1];
  const system = pick([
    [/iPhone/, "iPhone"],
    [/iPad/, "iPad"],
    [/Android/, "Android"],
    [/Windows/, "Windows"],
    [/Mac OS X/, isAppleMobile() ? "iPad" : "Mac"],
    [/CrOS/, "ChromeOS"],
    [/Linux/, "Linux"],
  ]);
  // The order matters: most of them also call themselves Chrome and Safari.
  const browser = pick([
    [/Edg/, "Edge"],
    [/SamsungBrowser/, "Samsung Internet"],
    [/OPR\//, "Opera"],
    [/Firefox|FxiOS/, "Firefox"],
    [/Chrome|CriOS/, "Chrome"],
    [/Safari/, "Safari"],
  ]);
  return [system, browser].filter(Boolean).join(" · ") || "Browser";
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

const sameBytes = (a: ArrayBuffer | null | undefined, b: Uint8Array) =>
  a != null && a.byteLength === b.length && new Uint8Array(a).every((v, i) => v === b[i]);

/** Null when the user said no. Must start from a click, or the browser won't ask. */
export async function turnPushOn(publicKey: string, locale: string): Promise<NotifySettings | null> {
  if ((await Notification.requestPermission()) !== "granted") return null;
  await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  const { pushManager } = await navigator.serviceWorker.ready;
  const key = keyBytes(publicKey);
  let current = await pushManager.getSubscription();
  // Signed up with a key this server no longer has, for example after a reinstall.
  if (current && !sameBytes(current.options.applicationServerKey, key)) {
    await current.unsubscribe();
    current = null;
  }
  current ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return saveNotifyDevice(current.toJSON(), deviceName(), locale);
}

/** Takes a device off the list, and when it's this one, tells the browser too. */
export async function turnPushOff(deviceId: number, isThisOne: boolean): Promise<NotifySettings> {
  const settings = await removeNotifyDevice(deviceId);
  if (isThisOne) await (await subscription())?.unsubscribe();
  return settings;
}
