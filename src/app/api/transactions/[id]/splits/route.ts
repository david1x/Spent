import { setTransactionSplits } from "@/server/db/queries/manual";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

/** Shares a transaction between categories; an empty list puts it back in one. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const { splits } = await readBody<{ splits: unknown[] }>(request);
  const parts = (Array.isArray(splits) ? splits : []).map((s) => {
    const part = (s ?? {}) as { categoryId?: unknown; amount?: unknown };
    return { categoryId: Number(part.categoryId), amount: Number(part.amount) };
  });
  return manualResponse(() => setTransactionSplits(workspaceId, Number(id), parts));
}
