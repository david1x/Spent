import { sendToWallet, takeBackFromWallet } from "@/server/db/queries/manual";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

type Context = { params: Promise<{ id: string }> };

/** This bank withdrawal is cash that went into a wallet. */
export async function PUT(request: Request, { params }: Context) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const { walletId } = await readBody<{ walletId: number }>(request);
  return manualResponse(() => sendToWallet(workspaceId, Number(id), Number(walletId)));
}

/** It didn't: count it as spending again. */
export async function DELETE(request: Request, { params }: Context) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  return manualResponse(() => takeBackFromWallet(workspaceId, Number(id)));
}
