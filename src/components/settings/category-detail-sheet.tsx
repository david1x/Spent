"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "@/lib/toast";
import { AlertTriangle, Trash2 } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input, InputGroup } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  deleteCategory,
  getCategories,
  setCategoryLabel,
  setCategoryParent,
  updateBudget,
  updateCategoryBudgetMode,
  updateCategoryCountsInSpending,
  updateCategoryDescription,
} from "@/lib/api";
import type { Category, CategoryWithData } from "@/lib/types";
import { formatWhole } from "@/components/home/home-format";
import { translateCategoryName } from "@/lib/i18n-data";
import type { Locale } from "@/i18n/routing";
import { HelpTip } from "@/components/ui/help-tip";

const NONE_VALUE = "__none__";
const DESCRIPTION_MAX = 500;
const LABEL_MAX = 60;

function useCategoryName(): (name: string) => string {
  const tCat = useTranslations("categoriesSeeded");
  return (name) => translateCategoryName(name, tCat);
}

export interface CategoryDetailSheetProps {
  categoryId: number | null;
  data: CategoryWithData | null;
  onClose: () => void;
}

export function CategoryDetailSheet({
  categoryId,
  data,
  onClose,
}: CategoryDetailSheetProps) {
  const open = categoryId !== null;
  const { data: allCategories } = useQuery({
    queryKey: ["categories"],
    queryFn: () => getCategories(),
    enabled: open,
  });
  const category = useMemo(
    () => allCategories?.find((c) => c.id === categoryId) ?? null,
    [allCategories, categoryId]
  );

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="w-full p-0 sm:max-w-md! md:max-w-lg!"
      >
        {category ? (
          <Body
            category={category}
            data={data}
            allCategories={allCategories ?? []}
            onClose={onClose}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Body({
  category,
  data,
  allCategories,
  onClose,
}: {
  category: Category;
  data: CategoryWithData | null;
  allCategories: Category[];
  onClose: () => void;
}) {
  const t = useTranslations("settings.categories");
  const nameOf = useCategoryName();
  const sameKind = allCategories.filter(
    (c) => c.kind === category.kind && c.id !== category.id
  );
  const eligibleParents = sameKind
    .filter((c) => c.parentId == null)
    .sort((a, b) => nameOf(a.name).localeCompare(nameOf(b.name)));
  const childCategories = useMemo(
    () =>
      allCategories
        .filter((c) => c.parentId === category.id)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [allCategories, category.id]
  );
  const isParentGroup = childCategories.length > 0 || data?.isParent === true;

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <SheetHeader
        className="gap-3 border-b border-border/40 p-6"
        style={{
          background: tint(category.color, 0.15),
        }}
      >
        <div className="flex items-center gap-3">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-background/70"
          >
            <span
              className="h-3 w-3 rounded-full"
              style={{ background: category.color }}
            />
          </div>
          <div className="min-w-0 flex-1">
            <SheetTitle>{nameOf(category.name)}</SheetTitle>
            <SheetDescription className="mt-0.5">
              {category.kind === "expense" ? t("kindExpense") : t("kindIncome")}
              {data?.parentName ? ` · ${t("inGroup", { group: nameOf(data.parentName) })}` : ""}
            </SheetDescription>
          </div>
        </div>
      </SheetHeader>

      <div className="flex-1 space-y-6 p-6">
        <NameSection key={category.id} category={category} />

        <BudgetSection category={category} data={data} />

        {category.kind === "expense" && !isParentGroup ? (
          <CountingSection category={category} />
        ) : null}

        <GroupSection
          category={category}
          eligibleParents={eligibleParents}
        />

        <DescriptionSection category={category} />

        <DeleteCategorySection
          category={category}
          transactionCount={data?.transactionCount ?? 0}
          isParentGroup={isParentGroup}
          childCategories={childCategories}
          onDeleted={onClose}
        />
      </div>
    </div>
  );
}

function parseDeleteCategoryError(message: string): string[] | null {
  try {
    const body = JSON.parse(message) as {
      error?: string;
      children?: { name: string }[];
    };
    if (body.error === "has-children" && body.children?.length) {
      return body.children.map((c) => c.name);
    }
  } catch {
    /* not JSON */
  }
  return null;
}

function DeleteCategorySection({
  category,
  transactionCount,
  isParentGroup,
  childCategories,
  onDeleted,
}: {
  category: Category;
  transactionCount: number;
  isParentGroup: boolean;
  childCategories: Category[];
  onDeleted: () => void;
}) {
  const t = useTranslations("settings.categories");
  const tCommon = useTranslations("common");
  const nameOf = useCategoryName();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const mutation = useMutation({
    mutationFn: () => deleteCategory(category.id),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["categories"] });
      queryClient.invalidateQueries({ queryKey: ["summary"] });
      queryClient.invalidateQueries({ queryKey: ["transactions"] });
      toast.success(
        t("deletedToast", { count: result.unassignedTransactionCount })
      );
      setOpen(false);
      onDeleted();
    },
    onError: (err: Error) => {
      const names =
        parseDeleteCategoryError(err.message) ??
        (childCategories.length > 0
          ? childCategories.map((c) => c.name)
          : null);
      if (names && names.length > 0) {
        toast.error(t("deleteHasChildrenNamed", { names: names.map(nameOf).join(", ") }));
      } else if (
        err.message.includes("has-children") ||
        err.message.includes("409")
      ) {
        toast.error(t("deleteHasChildren"));
      } else {
        toast.error(t("deleteFailed"));
      }
    },
  });

  return (
    <>
      <section className="rounded-xl border border-destructive/30 bg-destructive/5 p-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">{t("deleteTitle")}</div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {isParentGroup ? t("deleteParentHint") : t("deleteHint")}
            </p>
            {isParentGroup && childCategories.length > 0 ? (
              <ul className="mt-2 list-disc space-y-0.5 ps-4 text-xs text-foreground/80">
                {childCategories.map((child) => (
                  <li key={child.id}>{nameOf(child.name)}</li>
                ))}
              </ul>
            ) : null}
            <Button
              variant="destructive"
              size="sm"
              className="mt-3 gap-1.5"
              onClick={() => setOpen(true)}
              disabled={isParentGroup}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t("deleteButton")}
            </Button>
          </div>
        </div>
      </section>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t("confirmDeleteTitle", { name: nameOf(category.name) })}
            </DialogTitle>
            <DialogDescription>
              {t("confirmDeleteDescription", { count: transactionCount })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tCommon("cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => mutation.mutate()}
              disabled={mutation.isPending}
            >
              {mutation.isPending ? tCommon("deleting") : t("deleteButton")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function BudgetSection({
  category,
  data,
}: {
  category: Category;
  data: CategoryWithData | null;
}) {
  const t = useTranslations("settings.categories");
  const locale = useLocale() as Locale;
  const queryClient = useQueryClient();
  const isBudgeted = category.budgetMode === "budgeted";

  const modeMutation = useMutation({
    mutationFn: (next: "budgeted" | "tracking") =>
      updateCategoryBudgetMode(category.id, next),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["summary"] });
      queryClient.invalidateQueries({ queryKey: ["categories"] });
    },
  });

  const budgetMutation = useMutation({
    mutationFn: (amount: number | null) => updateBudget(category.id, amount),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["summary"] });
    },
  });

  const [amount, setAmount] = useState(
    data ? String(Math.round(data.budget * 100) / 100) : ""
  );

  useEffect(() => {
    if (data) setAmount(String(Math.round(data.budget * 100) / 100));
  }, [data]);

  const handleBlur = () => {
    if (!data) return;
    const parsed = Number(amount);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    if (Math.abs(parsed - data.budget) < 0.005) return;
    budgetMutation.mutate(parsed);
  };

  return (
    <section>
      <div className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {t("budget")}
      </div>
      <div className="mt-3 rounded-xl border border-border bg-card p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-1.5">
              <Label htmlFor={`mode-${category.id}`} className="text-sm font-medium">
                {isBudgeted ? t("budgeted") : t("trackingOnly")}
              </Label>
              <HelpTip topic="budgetOrTracking" />
            </div>
            <p className="text-xs text-muted-foreground">
              {isBudgeted
                ? t("budgetedHint")
                : t("trackingHint")}
            </p>
          </div>
          <Switch
            id={`mode-${category.id}`}
            checked={isBudgeted}
            onCheckedChange={(next) =>
              modeMutation.mutate(next ? "budgeted" : "tracking")
            }
          />
        </div>

        {isBudgeted ? (
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <Label htmlFor={`budget-${category.id}`}>{t("monthlyBudget")}</Label>
              <HelpTip topic="budgetAmount" />
            </div>
            <InputGroup prefix="₪">
              <Input
                id={`budget-${category.id}`}
                type="number"
                className="text-end tabular-nums"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                onBlur={handleBlur}
                inputMode="decimal"
                min={0}
                step="any"
              />
            </InputGroup>
            {data ? (
              <p className="text-[11px] text-muted-foreground">
                {t("spentThisMonth", { amount: formatWhole(data.spent, locale) })}
                {data.vsTypical && data.vsTypical.typical > 0
                  ? ` · ${t("typical", { amount: formatWhole(data.vsTypical.typical, locale) })}`
                  : null}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** What the category is called in the language on screen. */
function NameSection({ category }: { category: Category }) {
  const t = useTranslations("settings.categories");
  const locale = useLocale() as Locale;
  const nameOf = useCategoryName();
  const queryClient = useQueryClient();
  const shown = nameOf(category.name);
  const [draft, setDraft] = useState<string | null>(null);
  const own = category.labels[locale] != null;

  const mutation = useMutation({
    mutationFn: (text: string | null) => setCategoryLabel(category.id, locale, text),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["categories"] });
      setDraft(null);
      toast.success(t("nameSaved"));
    },
    onError: () => toast.error(t("nameFailed")),
  });
  const save = () => {
    const next = draft?.trim();
    if (!next || next === shown) return setDraft(null);
    mutation.mutate(next);
  };

  return (
    <section>
      <div className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {t("nameTitle")}
      </div>
      <div className="mt-3 space-y-2 rounded-xl border border-border bg-card p-4">
        <Label htmlFor={`name-${category.id}`}>{t("nameLabel")}</Label>
        <div className="flex gap-2">
          <Input
            id={`name-${category.id}`}
            value={draft ?? shown}
            maxLength={LABEL_MAX}
            disabled={mutation.isPending}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
          />
          <Button onClick={save} disabled={mutation.isPending || !draft?.trim() || draft.trim() === shown}>
            {t("nameSave")}
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>
            {t("nameHint")}
            {shown !== category.name ? (
              <>
                {" "}
                {t("nameOriginal")} <bdi>{category.name}</bdi>
              </>
            ) : null}
          </span>
          {own ? (
            <button
              type="button"
              onClick={() => mutation.mutate(null)}
              disabled={mutation.isPending}
              className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("nameReset")}
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function CountingSection({ category }: { category: Category }) {
  const t = useTranslations("settings.categories");
  const nameOf = useCategoryName();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (next: boolean) =>
      updateCategoryCountsInSpending(category.id, next),
    onSuccess: (_result, next) => {
      // Every total in the app depends on this flag.
      queryClient.invalidateQueries();
      toast.success(
        next
          ? t("nowCounts", { name: nameOf(category.name) })
          : t("notCounted", { name: nameOf(category.name) })
      );
    },
    onError: () => toast.error(t("updateFailed")),
  });

  return (
    <section>
      <div className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {t("totals")}
      </div>
      <div className="mt-3 rounded-xl border border-border bg-card p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-1.5">
              <Label htmlFor={`counts-${category.id}`} className="text-sm font-medium">
                {t("countLabel")}
              </Label>
              <HelpTip topic="countsInTotals" />
            </div>
            <p className="text-xs text-muted-foreground">
              {category.countsInSpending
                ? t("countOn")
                : t("countOff")}
            </p>
          </div>
          <Switch
            id={`counts-${category.id}`}
            checked={category.countsInSpending}
            disabled={mutation.isPending}
            onCheckedChange={(next) => mutation.mutate(next)}
          />
        </div>
      </div>
    </section>
  );
}

function GroupSection({
  category,
  eligibleParents,
}: {
  category: Category;
  eligibleParents: Category[];
}) {
  const t = useTranslations("settings.categories");
  const nameOf = useCategoryName();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (parentId: number | null) =>
      setCategoryParent(category.id, parentId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["categories"] });
      queryClient.invalidateQueries({ queryKey: ["summary"] });
      toast.success(t("groupUpdated"));
    },
    onError: (err: Error) => {
      const reason = err.message;
      if (reason === "kind-mismatch") {
        toast.error(t("groupKindMismatch"));
      } else if (reason === "not-leaf-target") {
        toast.error(t("groupNotTop"));
      } else if (reason === "child-has-children") {
        toast.error(t("groupHasChildren"));
      } else {
        toast.error(t("updateFailed"));
      }
    },
  });
  const current =
    category.parentId == null ? NONE_VALUE : String(category.parentId);

  return (
    <section>
      <div className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {t("group")}
      </div>
      <div className="mt-3 rounded-xl border border-border bg-card p-4 space-y-2">
        <div className="flex items-center gap-1.5">
          <Label>{t("parentGroup")}</Label>
          <HelpTip topic="parentGroup" />
        </div>
        <Select
          value={current}
          onValueChange={(v) => {
            if (!v) return;
            const next = v === NONE_VALUE ? null : Number(v);
            mutation.mutate(next);
          }}
        >
          <SelectTrigger>
            <SelectValue>
              {(value: string) => {
                const parent = eligibleParents.find((p) => String(p.id) === value);
                return parent ? nameOf(parent.name) : t("noParent");
              }}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE_VALUE}>{t("noParent")}</SelectItem>
            {eligibleParents.map((p) => (
              <SelectItem key={p.id} value={String(p.id)}>
                {nameOf(p.name)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground">
          {t("groupHint")}
        </p>
      </div>
    </section>
  );
}

function DescriptionSection({ category }: { category: Category }) {
  const t = useTranslations("settings.categories");
  const nameOf = useCategoryName();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(category.description ?? "");
  useEffect(() => {
    setValue(category.description ?? "");
  }, [category.description]);

  const mutation = useMutation({
    mutationFn: (next: string | null) =>
      updateCategoryDescription(category.id, next),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["categories"] });
      toast.success(t("descriptionSaved"));
    },
    onError: () => toast.error(t("updateFailed")),
  });

  const handleBlur = () => {
    const trimmed = value.trim();
    const current = (category.description ?? "").trim();
    if (trimmed === current) return;
    mutation.mutate(trimmed.length === 0 ? null : trimmed);
  };

  return (
    <section>
      <div className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {t("aiHint")}
      </div>
      <div className="mt-3 rounded-xl border border-border bg-card p-4 space-y-2">
        <div className="flex items-center gap-1.5">
          <Label htmlFor={`desc-${category.id}`}>{t("descriptionLabel")}</Label>
          <HelpTip topic="categoryDescription" />
        </div>
        <textarea
          id={`desc-${category.id}`}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={handleBlur}
          rows={4}
          maxLength={DESCRIPTION_MAX}
          placeholder={t("descriptionPlaceholder", { name: nameOf(category.name) })}
          className="block w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          disabled={mutation.isPending}
        />
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span>{t("descriptionNote")}</span>
          <span className="tabular-nums">
            {value.length} / {DESCRIPTION_MAX}
          </span>
        </div>
      </div>
    </section>
  );
}

function tint(color: string, alpha: number): string {
  return `color-mix(in oklab, ${color} ${Math.round(alpha * 100)}%, var(--card))`;
}
