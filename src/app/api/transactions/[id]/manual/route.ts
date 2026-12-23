import type { ManualTransactionInput } from "@/lib/types";
import { deleteManualTransaction, updateManualTransaction } from "@/server/db/queries/manual";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

type Context = { params: Promise<{ id: string }> };

/** Only transactions the user typed in can be rewritten or deleted; the bank's own rows are kept as reported. */
export async function PUT(request: Request, { params }: Context) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const body = await readBody<ManualTransactionInput>(request);
  return manualResponse(() => ({
    id: updateManualTransaction(workspaceId, Number(id), body as ManualTransactionInput),
  }));
}

export async function DELETE(request: Request, { params }: Context) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  return manualResponse(() => deleteManualTransaction(workspaceId, Number(id)));
}
