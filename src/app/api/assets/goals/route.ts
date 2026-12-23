import { setAssetGoal } from "@/server/db/queries/assets";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import type { AssetInput } from "@/lib/assets-types";

/** The goal of any savings account, including one the bank reports. Null removes it. */
export async function PUT(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const body = await readBody<{ credentialId: number; accountNumber: string; goal: AssetInput["goal"] }>(request);
  return manualResponse(() => setAssetGoal(workspaceId, Number(body.credentialId), body.accountNumber, body.goal));
}
