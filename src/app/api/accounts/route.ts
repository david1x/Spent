import { createManualAccount, listManualAccounts, type ManualAccountInput } from "@/server/db/queries/manual";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import { NextResponse } from "next/server";

/** Accounts kept by hand to spend from: a cash wallet, or a bank Spent can't connect to. */
export async function GET(request: Request) {
  const accounts = listManualAccounts(getWorkspaceIdFromRequest(request));
  return NextResponse.json(accounts.filter((a) => a.purpose === "spending"));
}

export async function POST(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const body = await readBody<ManualAccountInput>(request);
  return manualResponse(() => ({ id: createManualAccount(workspaceId, body as ManualAccountInput) }));
}
