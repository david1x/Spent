import { NextResponse } from "next/server";
import { readPreview } from "@/server/sync/preview";

/** The sync's browser as it looks now. Holds the request a few seconds until something changes. */
export async function GET(request: Request, { params }: { params: Promise<{ credentialId: string }> }) {
  const credentialId = Number((await params).credentialId);
  const after = Number(new URL(request.url).searchParams.get("after") ?? "0");
  const preview = Number.isInteger(credentialId)
    ? await readPreview(credentialId, Number.isFinite(after) ? after : 0, request.signal)
    : null;
  // Pictures of a bank's page never go into a cache.
  const headers = { "Cache-Control": "no-store" };
  return preview
    ? NextResponse.json(preview, { headers })
    : NextResponse.json({ error: "not found" }, { status: 404, headers });
}
