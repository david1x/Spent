import "server-only";

const TIMEOUT_MS = 15_000;
const WEBHOOK = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d{5,25})\/([\w-]{20,200})$/;

/** The address in one form, or null when it isn't a Discord webhook. Nothing else is ever called. */
export function parseWebhook(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = WEBHOOK.exec(value.trim().replace(/[?#].*$/, ""));
  return m ? `https://discord.com/api/webhooks/${m[1]}/${m[2]}` : null;
}

/** Shop names can hold characters Discord would read as formatting. */
const plain = (text: string) => text.replace(/([\\*_~`|>#[\]()<])/g, "\\$1");

/** gone: the webhook was deleted in Discord. */
export type DiscordResult = "sent" | "gone" | "refused" | "unreachable";

export async function sendDiscord(webhook: string, message: { title: string; body: string }): Promise<DiscordResult> {
  let status: number;
  try {
    const res = await fetch(`${webhook}?wait=true`, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Spent",
        content: `**${plain(message.title)}**\n${plain(message.body)}`.slice(0, 2000),
        allowed_mentions: { parse: [] },
      }),
    });
    status = res.status;
  } catch {
    return "unreachable";
  }
  if (status >= 200 && status < 300) return "sent";
  if (status === 401 || status === 404) return "gone";
  // The address is a password of its own, so it stays out of the log.
  console.error(`[notify] Discord answered ${status}`);
  return status >= 500 || status === 429 ? "unreachable" : "refused";
}
