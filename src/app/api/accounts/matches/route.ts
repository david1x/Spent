import { NextResponse } from "next/server";
import { dismissManualMatch, listManualMatches, mergeManualMatch } from "@/server/db/queries/manual";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

/** Typed-in transactions a bank has since reported too. */
export async function GET(request: Request) {
  return NextResponse.json(listManualMatches(getWorkspaceIdFromRequest(request)));
}

export async function POST(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { manualId, bankId, action } = await readBody<{ manualId: number; bankId: number; action: string }>(request);
  if (action !== "merge" && action !== "dismiss") {
    return NextResponse.json({ error: "action must be 'merge' or 'dismiss'" }, { status: 400 });
  }
  const apply = action === "merge" ? mergeManualMatch : dismissManualMatch;
  return manualResponse(() => apply(workspaceId, Number(manualId), Number(bankId)));
}
