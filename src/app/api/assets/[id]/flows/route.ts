import { addAssetFlow } from "@/server/db/queries/assets";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import type { AssetFlowInput } from "@/lib/assets-types";

/** Money put in or taken out, typed in by hand. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const body = await readBody<AssetFlowInput>(request);
  return manualResponse(() => addAssetFlow(workspaceId, Number(id), body));
}
