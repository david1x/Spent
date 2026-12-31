import { NextResponse } from "next/server";
import { parseWebhook, sendDiscord } from "@/server/notify/discord";
import { notifyError, rememberLanguage } from "@/server/notify/http";
import { getNotifySettings, removeWebhook, saveWebhook } from "@/server/notify/store";
import { noticeText } from "@/server/notify/text";

/** Connects a Discord channel. A first message goes out, and the address is kept only if it arrives. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const url = parseWebhook(body.url);
  if (!url) return notifyError("badWebhook");
  rememberLanguage(body.locale);
  const { t } = noticeText();
  const result = await sendDiscord(url, { title: t("connected.title"), body: t("connected.body") });
  if (result !== "sent") return notifyError(result === "gone" ? "webhookGone" : result, 502);
  saveWebhook(url);
  return NextResponse.json(getNotifySettings());
}

export function DELETE() {
  removeWebhook();
  return NextResponse.json(getNotifySettings());
}
