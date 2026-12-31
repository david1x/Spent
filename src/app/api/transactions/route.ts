import { NextResponse } from "next/server";
import {
  queryTransactions,
  type TransactionKindFilter,
} from "@/server/db/queries/transactions";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import { readListParams } from "@/server/lib/transaction-list-params";
import { withRequestScope } from "@/server/lib/scope";
import { createManualTransaction } from "@/server/db/queries/manual";
import { manualResponse, readBody } from "@/server/lib/manual-response";
import type { ManualTransactionInput } from "@/lib/types";

function parseKind(raw: string | null): TransactionKindFilter | undefined {
  if (
    raw === "expense" ||
    raw === "income" ||
    raw === "all" ||
    raw === "spending" ||
    raw === "counted_income" ||
    raw === "not_counted"
  ) {
    return raw;
  }
  return undefined;
}

async function handleGET(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { searchParams } = new URL(request.url);

  const result = queryTransactions(workspaceId, {
    ...readListParams(searchParams),
    sort: searchParams.get("sort") ?? undefined,
    order: (searchParams.get("order") as "asc" | "desc") ?? undefined,
    limit: searchParams.has("limit")
      ? Number(searchParams.get("limit"))
      : undefined,
    offset: searchParams.has("offset")
      ? Number(searchParams.get("offset"))
      : undefined,
    kind: parseKind(searchParams.get("kind")),
    withAggregates: searchParams.get("aggregates") === "1",
  });

  return NextResponse.json(result);
}

/** A transaction the user types in. */
export async function POST(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const body = await readBody<ManualTransactionInput>(request);
  return manualResponse(() => ({ id: createManualTransaction(workspaceId, body as ManualTransactionInput) }));
}

/** Every total in this route follows the budget scope (bank bundles) the client picked. */
export async function GET(...args: Parameters<typeof handleGET>) {
  const [request] = args;
  return withRequestScope(request, getWorkspaceIdFromRequest(request), () => handleGET(...args));
}
