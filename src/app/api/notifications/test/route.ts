import { NextResponse } from "next/server";
import { sendDiscord } from "@/server/notify/discord";
import { notifyError } from "@/server/notify/http";
import { pushTo } from "@/server/notify/send";
import { listDevices, readWebhook, removeWebhook } from "@/server/notify/store";
import { noticeText } from "@/server/notify/text";

/** Sends a sample to one device ({ deviceId }) or to Discord ({ discord: true }). */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { deviceId?: unknown; discord?: unknown };
  const { t } = noticeText();
  const sample = { title: t("test.title"), body: t("test.body") };
  if (body.discord === true) {
    const url = readWebhook();
    if (!url) return notifyError("webhookGone", 404);
    const result = await sendDiscord(url, sample);
    if (result === "gone") removeWebhook();
    return result === "sent" ? NextResponse.json({ ok: true }) : notifyError(result === "gone" ? "webhookGone" : result, 502);
  }
  const device = listDevices().find((d) => d.id === body.deviceId);
  if (!device) return notifyError("deviceGone", 404);
  const result = await pushTo(device, { ...sample, url: "/settings/notifications", tag: "test" });
  return result === "sent" ? NextResponse.json({ ok: true }) : notifyError(result === "gone" ? "deviceGone" : result, 502);
}
