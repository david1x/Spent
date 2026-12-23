import { NextResponse } from "next/server";
import { getCategoryUsage } from "@/server/db/queries/categories";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

/** Category ids by how often they were used lately, most used first. */
export async function GET(request: Request) {
  return NextResponse.json(getCategoryUsage(getWorkspaceIdFromRequest(request)));
}
