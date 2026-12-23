import { NextResponse } from "next/server";
import { createAsset } from "@/server/db/queries/assets";
import { buildAssets } from "@/server/insights/assets";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import type { AssetInput } from "@/lib/assets-types";

/** Savings and investments, and how they add up with everything else. Always the whole workspace, whatever the budget scope. */
export async function GET(request: Request) {
  return NextResponse.json(buildAssets(getWorkspaceIdFromRequest(request)));
}

export async function POST(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const body = await readBody<AssetInput>(request);
  return manualResponse(() => ({ id: createAsset(workspaceId, body) }));
}
