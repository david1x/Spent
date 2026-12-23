import { NextResponse } from "next/server";
import {
  setTransactionKind,
  setTransactionNeedsReview,
  getTransactionContext,
  setTransactionText,
  setChargedAmount,
  ChargedAmountError,
  setTransactionSpread,
  setTransactionOneTime,
  SpreadError,
} from "@/server/db/queries/transactions";
import { recordMerchantCategory, sameMerchantTransactionIds } from "@/server/lib/merchant-memory";
import { applyCategoryChange } from "@/server/lib/category-change";
import { getAllCategories } from "@/server/db/queries/categories";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const body = (await request.json()) as { categoryId: number; applyToMerchant?: boolean };

  if (!body.categoryId) {
    return NextResponse.json(
      { error: "categoryId is required" },
      { status: 400 }
    );
  }

  const result = applyCategoryChange(workspaceId, Number(id), body.categoryId, body.applyToMerchant === true);
  return NextResponse.json({
    success: true,
    applied: result.applied,
    // Offer "apply to all" when other rows from this merchant still differ.
    sameMerchantCount: result.sameMerchantCount,
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as {
    kind?: unknown;
    approve?: unknown;
    displayName?: unknown;
    note?: unknown;
    applyNameToMerchant?: unknown;
    chargedAmount?: unknown;
    spreadMonths?: unknown;
    oneTime?: unknown;
  };

  const numericId = Number(id);

  // Count the payment over several months (a number), or in full again (null).
  if ("spreadMonths" in body) {
    const months = body.spreadMonths;
    if (months !== null && typeof months !== "number") {
      return NextResponse.json({ error: "spreadMonths must be a number or null" }, { status: 400 });
    }
    try {
      if (!setTransactionSpread(workspaceId, numericId, months)) {
        return NextResponse.json({ error: "not found" }, { status: 404 });
      }
    } catch (err) {
      if (err instanceof SpreadError) return NextResponse.json({ error: err.message }, { status: 400 });
      throw err;
    }
    return NextResponse.json({ success: true });
  }

  if ("oneTime" in body) {
    if (typeof body.oneTime !== "boolean") {
      return NextResponse.json({ error: "oneTime must be true or false" }, { status: 400 });
    }
    if (!setTransactionOneTime(workspaceId, numericId, body.oneTime)) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  }

  // A foreign purchase's shekel amount, typed in by the user (null: automatic).
  // Comes with the name and note from the same dialog, so it doesn't return.
  if ("chargedAmount" in body) {
    const amount = body.chargedAmount;
    if (amount !== null && typeof amount !== "number") {
      return NextResponse.json({ error: "chargedAmount must be a number or null" }, { status: 400 });
    }
    try {
      if (!setChargedAmount(workspaceId, numericId, amount)) {
        return NextResponse.json({ error: "not found" }, { status: 404 });
      }
    } catch (err) {
      if (err instanceof ChargedAmountError) return NextResponse.json({ error: err.message }, { status: 400 });
      throw err;
    }
    if (!("displayName" in body) && !("note" in body)) {
      return NextResponse.json({ success: true, applied: 0, sameMerchantCount: 0 });
    }
  }

  // The user's name and note for the row. A name can then be given to the
  // merchant's other rows too, the way a category can.
  if ("displayName" in body || "note" in body) {
    const text = (v: unknown) => (typeof v === "string" ? v : v === null ? null : undefined);
    const displayName = text(body.displayName);
    const note = text(body.note);
    if (("displayName" in body && displayName === undefined) || ("note" in body && note === undefined)) {
      return NextResponse.json({ error: "displayName and note must be strings or null" }, { status: 400 });
    }
    if (setTransactionText(workspaceId, [numericId], { displayName, note }) === 0) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    const others = sameMerchantTransactionIds(workspaceId, numericId, undefined, true);
    let applied = 0;
    if (body.applyNameToMerchant === true && displayName !== undefined) {
      applied = setTransactionText(workspaceId, others, { displayName });
    }
    return NextResponse.json({
      success: true,
      applied,
      sameMerchantCount: body.applyNameToMerchant === true ? 0 : others.length,
    });
  }

  if (body.approve === true) {
    const ctx = getTransactionContext(workspaceId, numericId);
    if (!ctx) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    setTransactionNeedsReview(workspaceId, numericId, false);
    if (
      ctx.categoryId != null &&
      (ctx.kind === "expense" || ctx.kind === "income")
    ) {
      const category = getAllCategories(workspaceId).find(
        (c) => c.id === ctx.categoryId
      );
      if (
        category &&
        (category.kind === "expense" || category.kind === "income")
      ) {
        recordMerchantCategory(
          workspaceId,
          ctx.description,
          ctx.categoryId,
          category.kind,
          "approved-ai"
        );
      }
    }
    return NextResponse.json({ success: true });
  }

  if (
    body.kind !== "expense" &&
    body.kind !== "income" &&
    body.kind !== "transfer"
  ) {
    return NextResponse.json(
      { error: "kind must be 'expense', 'income', or 'transfer', or set approve:true" },
      { status: 400 }
    );
  }

  setTransactionKind(workspaceId, numericId, body.kind);

  return NextResponse.json({ success: true });
}
