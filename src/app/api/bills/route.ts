import { NextResponse } from "next/server";
import { billDetail, buildBills } from "@/server/insights/bills";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import { withRequestScope } from "@/server/lib/scope";

/** The card bills. With ?cycle=YYYY-MM-DD (a billing month's last day), what that bill is made of. */
export async function GET(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const cycle = new URL(request.url).searchParams.get("cycle");
  return withRequestScope(request, workspaceId, () => {
    if (cycle === null) return NextResponse.json(buildBills(workspaceId));
    const detail = billDetail(workspaceId, cycle);
    return detail ? NextResponse.json(detail) : NextResponse.json({ error: "No such bill" }, { status: 404 });
  });
}
