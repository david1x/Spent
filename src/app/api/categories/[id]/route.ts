import { NextResponse } from "next/server";
import {
  deleteCategory,
  setCategoryParent,
  updateCategoryBudgetMode,
  updateCategoryCountsInSpending,
  updateCategoryDescription,
} from "@/server/db/queries/categories";
import { MAX_LABEL_LENGTH, setCategoryLabel } from "@/server/db/queries/category-labels";
import { isLocale } from "@/i18n/routing";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

const MAX_DESCRIPTION_LENGTH = 500;

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const categoryId = Number(id);
  if (!Number.isFinite(categoryId)) {
    return NextResponse.json({ error: "invalid id" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  const typed = body as {
    budgetMode?: unknown;
    description?: unknown;
    parentId?: unknown;
    countsInSpending?: unknown;
    /** A name in one language. Null goes back to the automatic one. */
    label?: { locale?: unknown; text?: unknown } | null;
  };

  let applied = false;

  if (typed.label != null) {
    const { locale, text } = typed.label;
    const label = typeof text === "string" ? text.trim() : null;
    if (typeof locale !== "string" || !isLocale(locale) || (label !== null && label.length > MAX_LABEL_LENGTH)) {
      return NextResponse.json({ error: "invalid label" }, { status: 400 });
    }
    if (!setCategoryLabel(workspaceId, categoryId, locale, label || null)) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    applied = true;
  }

  if (typed.countsInSpending !== undefined) {
    if (typeof typed.countsInSpending !== "boolean") {
      return NextResponse.json(
        { error: "countsInSpending must be a boolean" },
        { status: 400 }
      );
    }
    const ok = updateCategoryCountsInSpending(
      workspaceId,
      categoryId,
      typed.countsInSpending
    );
    if (!ok) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    applied = true;
  }

  if (typed.budgetMode !== undefined) {
    if (typed.budgetMode !== "budgeted" && typed.budgetMode !== "tracking") {
      return NextResponse.json(
        { error: "budgetMode must be 'budgeted' or 'tracking'" },
        { status: 400 }
      );
    }
    const ok = updateCategoryBudgetMode(workspaceId, categoryId, typed.budgetMode);
    if (!ok) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    applied = true;
  }

  if (typed.description !== undefined) {
    if (typed.description !== null && typeof typed.description !== "string") {
      return NextResponse.json(
        { error: "description must be a string or null" },
        { status: 400 }
      );
    }
    if (
      typeof typed.description === "string" &&
      typed.description.length > MAX_DESCRIPTION_LENGTH
    ) {
      return NextResponse.json(
        { error: `description must be ${MAX_DESCRIPTION_LENGTH} chars or fewer` },
        { status: 400 }
      );
    }
    const ok = updateCategoryDescription(
      workspaceId,
      categoryId,
      typed.description as string | null
    );
    if (!ok) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    applied = true;
  }

  if (typed.parentId !== undefined) {
    if (typed.parentId !== null && typeof typed.parentId !== "number") {
      return NextResponse.json(
        { error: "parentId must be a number or null" },
        { status: 400 }
      );
    }
    const result = setCategoryParent(
      workspaceId,
      categoryId,
      typed.parentId as number | null
    );
    if (!result.ok) {
      const status =
        result.reason === "not-found" || result.reason === "target-not-found"
          ? 404
          : 400;
      return NextResponse.json(
        { error: result.reason },
        { status }
      );
    }
    applied = true;
  }

  if (!applied) {
    return NextResponse.json(
      { error: "no recognized fields in body" },
      { status: 400 }
    );
  }

  return NextResponse.json({ success: true });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { id } = await params;
  const categoryId = Number(id);
  if (!Number.isFinite(categoryId)) {
    return NextResponse.json({ error: "invalid id" }, { status: 400 });
  }

  const result = deleteCategory(workspaceId, categoryId);
  if (!result.ok) {
    if (result.reason === "not-found") {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    return NextResponse.json(
      {
        error: "has-children",
        message:
          "This category has subcategories. Delete each one before deleting this group.",
        children: result.children ?? [],
      },
      { status: 409 }
    );
  }

  return NextResponse.json({
    success: true,
    deletedCategoryId: result.deletedCategoryId,
    unassignedTransactionCount: result.unassignedTransactionCount,
  });
}
