import { alignBalances } from "@/server/db/queries/manual";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

/** What several accounts hold right now, typed in together. All of them are saved, or none. */
export async function PUT(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const body = await readBody<{ balances: unknown }>(request);
  return manualResponse(() => alignBalances(workspaceId, body.balances));
}
