import { NextResponse } from "next/server";
import { notifyError, rememberLanguage } from "@/server/notify/http";
import { getNotifySettings, removeDevice, saveDevice, vapidKeys } from "@/server/notify/store";
import { parseSubscription } from "@/server/notify/web-push";

const MAX_NAME = 60;

/** Turns notifications on for the browser that asks. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const target = parseSubscription(body.subscription);
  if (!target) return notifyError("badDevice");
  // Making the key, if it's missing, clears the list, so it has to come before saving.
  vapidKeys();
  rememberLanguage(body.locale);
  const name = typeof body.name === "string" ? body.name.trim().slice(0, MAX_NAME) : "";
  saveDevice(target, name || "Browser", typeof body.replaces === "string" ? body.replaces : null);
  return NextResponse.json(getNotifySettings());
}

export async function DELETE(request: Request) {
  removeDevice(Number(new URL(request.url).searchParams.get("id")));
  return NextResponse.json(getNotifySettings());
}
