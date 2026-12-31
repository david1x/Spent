import { NextResponse } from "next/server";
import { getNotifySettings, updateNotifyOptions } from "@/server/notify/store";
import type { NotifyOptions } from "@/lib/notify-types";

export const dynamic = "force-dynamic";

/** Who gets notifications and about what. The Discord address itself never leaves the server. */
export function GET() {
  return NextResponse.json(getNotifySettings());
}

export async function PUT(request: Request) {
  const body = (await request.json().catch(() => ({}))) as NotifyOptions;
  updateNotifyOptions(body);
  return NextResponse.json(getNotifySettings());
}
