import { deleteAssetValue, setAssetValue } from "@/server/db/queries/assets";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

type Context = { params: Promise<{ id: string }> };

/** What the account was worth on a day. */
export async function PUT(request: Request, { params }: Context) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const { day, value } = await readBody<{ day: string; value: number }>(request);
  return manualResponse(() => setAssetValue(workspaceId, Number(id), day, value));
}

export async function DELETE(request: Request, { params }: Context) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const { day } = await readBody<{ day: string }>(request);
  return manualResponse(() => deleteAssetValue(workspaceId, Number(id), day));
}
