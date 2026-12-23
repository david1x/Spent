import { NextResponse } from "next/server";
import { listPreviews } from "@/server/sync/preview";

/** Syncs that can be watched now, and failed ones whose last picture is still around. */
export async function GET() {
  return NextResponse.json(listPreviews(), { headers: { "Cache-Control": "no-store" } });
}
