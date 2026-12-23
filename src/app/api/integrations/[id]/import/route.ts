import { NextResponse } from "next/server";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import { ImportError, importTransactions } from "@/server/sync/import";
import { getWorkspaceSetting, setWorkspaceSetting } from "@/server/db/queries/settings";

/** How the columns were matched last time, as the import dialog saved it. Only that dialog reads it. */
const layoutKey = (credentialId: number) => `import_layout:${credentialId}`;
const MAX_LAYOUT_LENGTH = 10_000;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const saved = getWorkspaceSetting(workspaceId, layoutKey(Number((await params).id)));
  let layout: unknown = null;
  try {
    layout = saved ? JSON.parse(saved) : null;
  } catch {
    /* unreadable: start from a fresh guess */
  }
  return NextResponse.json({ layout });
}

/** Rows from a bank's exported file, already mapped to date/description/amount by the client. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const credentialId = Number(id);
  if (!Number.isInteger(credentialId) || credentialId <= 0) {
    return NextResponse.json({ message: "Invalid connection id." }, { status: 400 });
  }

  let body: { rows?: unknown; balance?: unknown; layout?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ message: "Invalid JSON body." }, { status: 400 });
  }
  if (!Array.isArray(body.rows)) {
    return NextResponse.json({ message: "rows must be an array." }, { status: 400 });
  }

  try {
    const result = importTransactions(workspaceId, credentialId, body.rows, body.balance);
    if (body.layout && typeof body.layout === "object") {
      const layout = JSON.stringify(body.layout);
      if (layout.length <= MAX_LAYOUT_LENGTH) setWorkspaceSetting(workspaceId, layoutKey(credentialId), layout);
    }
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof ImportError) {
      return NextResponse.json({ message: err.message }, { status: 400 });
    }
    console.error("[import] failed:", err);
    return NextResponse.json({ message: "The import failed. Check the server log for details." }, { status: 500 });
  }
}
