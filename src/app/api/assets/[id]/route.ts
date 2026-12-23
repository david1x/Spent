import { updateAsset } from "@/server/db/queries/assets";
import { deleteManualAccount } from "@/server/db/queries/manual";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import type { AssetInput } from "@/lib/assets-types";

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: Request, { params }: Context) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const body = await readBody<AssetInput>(request);
  return manualResponse(() => updateAsset(workspaceId, Number(id), body));
}

/** Payments linked to it count as spending again. */
export async function DELETE(request: Request, { params }: Context) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  return manualResponse(() => deleteManualAccount(workspaceId, Number(id)));
}
