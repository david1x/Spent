import "server-only";

import type { QueryParams } from "../db/queries/transactions";

export type TransactionListParams = Omit<QueryParams, "limit" | "offset" | "sort" | "order" | "kind" | "withAggregates">;

/** The filters of the Transactions page, as it sends them. */
export function readListParams(searchParams: URLSearchParams): TransactionListParams {
  // Support multi-id filter ("?categoryIds=1&categoryIds=2") for parent
  // category drilldowns (parent expands to its children client-side).
  const categoryIds = searchParams
    .getAll("categoryIds")
    .map((v) => Number(v))
    .filter((n) => Number.isFinite(n));

  const credentialIds = searchParams
    .getAll("credentialIds")
    .map((v) => Number(v))
    .filter((n) => Number.isFinite(n) && n > 0);

  // "12" is a whole login, "12:4321" one card under it.
  const accounts = searchParams
    .getAll("accounts")
    .filter((k) => /^\d+(:[A-Za-z0-9-]{1,32})?$/.test(k));

  return {
    from: searchParams.get("from") ?? undefined,
    to: searchParams.get("to") ?? undefined,
    search: searchParams.get("search") ?? undefined,
    category: searchParams.has("category") ? Number(searchParams.get("category")) : undefined,
    categoryIds: categoryIds.length > 0 ? categoryIds : undefined,
    provider: searchParams.get("provider") ?? undefined,
    credentialIds: credentialIds.length > 0 ? credentialIds : undefined,
    accounts: accounts.length > 0 ? accounts : undefined,
    reviewOnly: searchParams.get("review") === "1",
    byPurchaseDay: searchParams.get("dates") === "purchase",
  };
}
