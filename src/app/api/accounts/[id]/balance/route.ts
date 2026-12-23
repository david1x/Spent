import { setTypedBalance } from "@/server/db/queries/manual";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

/** What's in a bank account right now, typed in by the user. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const body = await readBody<{ balance: number; accountNumber: string }>(request);
  return manualResponse(() => setTypedBalance(workspaceId, Number(id), body.accountNumber, body.balance));
}
