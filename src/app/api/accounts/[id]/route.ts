import { deleteManualAccount, updateManualAccount, type ManualAccountInput } from "@/server/db/queries/manual";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

type Context = { params: Promise<{ id: string }> };

export async function PUT(request: Request, { params }: Context) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const body = await readBody<ManualAccountInput>(request);
  return manualResponse(() => updateManualAccount(workspaceId, Number(id), body as ManualAccountInput));
}

export async function DELETE(request: Request, { params }: Context) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  return manualResponse(() => deleteManualAccount(workspaceId, Number(id)));
}
