import { NextResponse } from "next/server";
import {
  accountBreakdown,
  countedRows,
  cycleBreakdown,
  depositBreakdown,
  feesBreakdown,
  homeNotCountedRows,
  leftOtherBreakdown,
  listBreakdown,
  merchantBreakdown,
  savedRows,
  statementBreakdown,
  upcomingBillBreakdown,
} from "@/server/insights/breakdown";
import { withRequestScope } from "@/server/lib/scope";
import { readListParams } from "@/server/lib/transaction-list-params";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";
import type { BreakdownRows, CyclePart } from "@/lib/breakdown-types";

export const dynamic = "force-dynamic";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PARTS: CyclePart[] = ["income", "spending", "saving", "card_bill", "other"];

/** Null: the request doesn't name a set, or leaves out what it needs. */
function read(workspaceId: number, q: URLSearchParams): BreakdownRows | null {
  const of = q.get("of");
  const day = (key: string) => {
    const v = q.get(key);
    return v && DAY.test(v) ? v : null;
  };
  const from = day("from");
  const to = day("to");
  const credentialId = Number(q.get("credentialId"));
  const accountNumber = q.get("accountNumber");
  switch (of) {
    case "spending":
    case "income": {
      if (!from || !to) return null;
      const raw = q.get("category");
      const category = raw === null || raw === "none" ? raw : raw.split(",").map(Number);
      if (Array.isArray(category) && !category.every(Number.isInteger)) return null;
      return countedRows(workspaceId, of, from, to, category, q.get("whole") === "true");
    }
    case "notCounted":
      return from && to ? homeNotCountedRows(workspaceId, from, to) : null;
    case "saved":
      return from && to ? savedRows(workspaceId, from, to) : null;
    case "deposits": {
      const source = q.get("source");
      if (!from || !to) return null;
      return depositBreakdown(workspaceId, from, to, source === "accounts" || source === "outside" ? source : null);
    }
    case "leftOther":
      return leftOtherBreakdown(workspaceId);
    case "cycle": {
      const part = PARTS.find((p) => p === q.get("part"));
      return part ? cycleBreakdown(workspaceId, part) : null;
    }
    case "statement": {
      const date = day("date");
      if (!date || !Number.isInteger(credentialId) || !accountNumber) return null;
      return statementBreakdown(workspaceId, { credentialId, accountNumber, date, immediate: q.get("immediate") === "true" });
    }
    case "account":
      if (!from || !Number.isInteger(credentialId) || !accountNumber) return null;
      return accountBreakdown(workspaceId, credentialId, accountNumber, from);
    case "merchant": {
      const merchant = q.get("merchant");
      return merchant ? merchantBreakdown(workspaceId, merchant, q.get("direction") === "in" ? "in" : "out") : null;
    }
    case "fees":
    case "foreign":
      return feesBreakdown(workspaceId, of, q.get("merchant"));
    case "upcomingBill": {
      const credentialId = Number(q.get("credentialId"));
      const date = day("date");
      return credentialId > 0 && date ? upcomingBillBreakdown(workspaceId, credentialId, date) : null;
    }
    case "listSpent":
    case "listIncome":
    case "listNotCounted":
      return listBreakdown(
        workspaceId,
        readListParams(new URLSearchParams(q.get("list") ?? "")),
        of === "listSpent" ? "spent" : of === "listIncome" ? "income" : "notCounted"
      );
    default:
      return null;
  }
}

/** The transactions behind a number. Follows the budget scope, like the number. */
export function GET(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  return withRequestScope(request, workspaceId, () => {
    const found = read(workspaceId, new URL(request.url).searchParams);
    return found ? NextResponse.json(found) : NextResponse.json({ error: "Unknown breakdown" }, { status: 400 });
  });
}
