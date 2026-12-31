"use client";

import { useState, type FormEvent, type ReactElement } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getBudgets, updateBudget, updateCategoryBudgetMode } from "@/lib/api";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { formatCurrency } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { Budget } from "@/lib/types";
import type { Locale } from "@/i18n/routing";
import { useAccess } from "@/components/access-provider";
import { HelpTip } from "@/components/ui/help-tip";

/**
 * Set or change a category's monthly budget from wherever the category shows
 * up (Budget, Home, Over time, Transactions), without a trip to Settings.
 * `trigger` is the element that opens it.
 */
export function BudgetEditPopover({
  categoryId,
  categoryName,
  amount,
  rollup = false,
  trigger,
  align = "end",
}: {
  categoryId: number;
  categoryName: string;
  /** Budget on show; 0 or null when there is none. The editor reads the stored one. */
  amount: number | null;
  /** The amount on show is the sum of the subcategories. */
  rollup?: boolean;
  trigger: ReactElement;
  align?: "start" | "center" | "end";
}) {
  const t = useTranslations("budgetEdit");
  const locale = useLocale() as Locale;
  const [open, setOpen] = useState(false);
  const { readOnly, ownerName } = useAccess();
  if (readOnly) {
    // A viewer sees the budget, can't set one: no "Set budget" prompts, and
    // an existing amount opens a note instead of the editor.
    if (!(amount != null && amount > 0)) return null;
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={trigger} />
        <PopoverContent align={align} className="w-64 p-3 text-sm">
          <div className="font-medium">
            <bdi>{categoryName}</bdi>: {formatCurrency(amount, "ILS", locale)}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {ownerName ? t("onlyOwnerNamed", { owner: ownerName }) : t("onlyOwner")}
          </p>
        </PopoverContent>
      </Popover>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent align={align} className="w-72 p-4">
        {/* Remounted on each open so the field starts from the saved amount. */}
        {open ? (
          <BudgetEditor
            categoryId={categoryId}
            categoryName={categoryName}
            rollup={rollup}
            onDone={() => setOpen(false)}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The same editor in a dialog, for places that start from a menu item rather
 * than a visible amount (a transaction's menu). Looks up the current budget.
 */
export function BudgetEditDialog({
  category,
  onClose,
}: {
  category: { id: number; name: string } | null;
  onClose: () => void;
}) {
  const t = useTranslations("budgetEdit");
  return (
    <Dialog open={category !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogTitle className="sr-only">{category ? t("title", { name: category.name }) : t("dialogTitle")}</DialogTitle>
        {category ? (
          <BudgetEditor key={category.id} categoryId={category.id} categoryName={category.name} onDone={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface EditorProps {
  categoryId: number;
  categoryName: string;
  rollup?: boolean;
  onDone: () => void;
}

/** Starts from the stored budget, since the one on show may include what carried over. */
function BudgetEditor(props: EditorProps) {
  const { data: budgets } = useQuery({ queryKey: ["budgets"], queryFn: getBudgets });
  if (!budgets) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-9" />
        <Skeleton className="h-9" />
      </div>
    );
  }
  return <BudgetForm {...props} budget={budgets.find((b) => b.categoryId === props.categoryId)} />;
}

function BudgetForm({ categoryId, categoryName, rollup, budget, onDone }: EditorProps & { budget: Budget | undefined }) {
  const t = useTranslations("budgetEdit");
  const locale = useLocale() as Locale;
  const amount = budget?.monthlyAmount ?? null;
  const [rollover, setRollover] = useState(budget?.rollover ?? false);
  const queryClient = useQueryClient();
  const has = amount != null && amount > 0;
  const [draft, setDraft] = useState(has ? String(Math.round(amount * 100) / 100) : "");
  const [saving, setSaving] = useState(false);
  const parsed = draft.trim() === "" ? null : Number(draft);
  const invalid = parsed != null && (!Number.isFinite(parsed) || parsed < 0);

  const save = async (next: number | null) => {
    setSaving(true);
    try {
      // A tracking-only category ignores its budget, so setting one budgets it.
      if (next != null && next > 0) await updateCategoryBudgetMode(categoryId, "budgeted");
      await updateBudget(categoryId, next != null && next > 0 ? next : null, next != null && next > 0 ? rollover : undefined);
      void queryClient.invalidateQueries();
      toast.success(
        next != null && next > 0
          ? t("saved", { name: categoryName, amount: formatCurrency(next, "ILS", locale) })
          : t("removed", { name: categoryName })
      );
      onDone();
    } catch {
      toast.error(t("failed"));
    } finally {
      setSaving(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!invalid) void save(parsed);
  };

  return (
    // Portaled, but React events still bubble to the page; keep clicks and keys
    // from reaching a clickable card underneath (which would open its sheet).
    <form
      onSubmit={submit}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      className="space-y-3"
    >
      <div>
        <div className="flex items-center gap-1.5 text-sm font-medium">
          {t("title", { name: categoryName })}
          <HelpTip topic="budgetAmount" />
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">{rollup && !has ? t("rollupHint") : t("hint")}</p>
      </div>
      <label className="flex items-center gap-2 rounded-md border border-input bg-background px-3 focus-within:ring-2 focus-within:ring-ring">
        <span className="text-sm text-muted-foreground">₪</span>
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          autoFocus
          value={draft}
          placeholder={t("none")}
          aria-label={t("inputLabel", { name: categoryName })}
          aria-invalid={invalid}
          onChange={(e) => setDraft(e.target.value)}
          className={cn(
            "h-9 w-full min-w-0 bg-transparent text-sm tabular-nums outline-none placeholder:text-muted-foreground",
            invalid && "text-destructive"
          )}
        />
        <span className="shrink-0 text-xs text-muted-foreground">{t("perMonth")}</span>
      </label>
      <label className="flex cursor-pointer items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-[13px] font-medium">{t("rollover")}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground text-pretty">{t("rolloverHint")}</span>
        </span>
        <Switch checked={rollover} onCheckedChange={setRollover} disabled={saving} className="mt-0.5" />
      </label>
      <div className="flex items-center justify-between gap-2">
        {has ? (
          <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => void save(null)}>
            {t("remove")}
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" size="sm" disabled={saving || invalid}>
          {saving ? t("saving") : t("save")}
        </Button>
      </div>
    </form>
  );
}
