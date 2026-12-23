import { dismissAssetSuggestion, linkToAsset } from "@/server/db/queries/assets";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import type { AssetLinkInput } from "@/lib/assets-types";

/** This payment went to a savings or investment account, so it isn't spending. */
export async function POST(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const body = await readBody<AssetLinkInput>(request);
  return manualResponse(() => linkToAsset(workspaceId, body));
}

/** It only looked like savings: don't suggest it again. */
export async function DELETE(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { transactionId } = await readBody<{ transactionId: number }>(request);
  return manualResponse(() => dismissAssetSuggestion(workspaceId, transactionId));
}
