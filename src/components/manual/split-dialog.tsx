"use client";

import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCurrency } from "@/lib/formatters";
import { translateCategoryName } from "@/lib/i18n-data";
import { transactionName } from "@/lib/transaction-name";
import type { Category, TransactionWithCategory } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { Locale } from "@/i18n/routing";

/** Matches MAX_SPLITS in src/server/db/queries/manual.ts. */
const MAX_PARTS = 12;

export function canSplit(txn: TransactionWithCategory): boolean {
  return txn.kind !== "transfer" && Math.abs(txn.chargedAmount) >= 0.02;
}

interface Part {
  key: number;
  categoryId: number | null;
  amount: string;
}

const cents = (value: string): number => {
  const n = Number(value);
  return value.trim() === "" || !Number.isFinite(n) ? 0 : Math.round(n * 100);
};
const fromCents = (n: number) => String(n / 100);

/** Share one purchase between several categories (a supermarket run with a birthday present in it). */
export function SplitDialog({
  txn,
  categories,
  onClose,
  onSave,
}: {
  txn: TransactionWithCategory | null;
  categories: Category[];
  onClose: () => void;
  /** An empty list puts it back in one category. */
  onSave: (txn: TransactionWithCategory, parts: { categoryId: number; amount: number }[]) => Promise<boolean>;
}) {
  const t = useTranslations("manual.split");
  return (
    <Dialog open={txn !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader className="pe-8">
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("hint")}</DialogDescription>
        </DialogHeader>
        {txn ? <SplitForm key={txn.id} txn={txn} categories={categories} onClose={onClose} onSave={onSave} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** Saved parts as shares of the current amount, which a bank correction may have changed. */
function initialParts(txn: TransactionWithCategory, total: number): Part[] {
  const saved = txn.splits ?? [];
  if (saved.length < 2) {
    return [
      { key: 0, categoryId: txn.categoryId, amount: "" },
      { key: 1, categoryId: null, amount: "" },
    ];
  }
  const sum = saved.reduce((s, p) => s + p.amount, 0);
  const scaled = saved.map((p) => Math.round((p.amount / sum) * total));
  scaled[0] += total - scaled.reduce((s, c) => s + c, 0);
  return saved.map((p, i) => ({ key: i, categoryId: p.categoryId, amount: fromCents(scaled[i]) }));
}

function SplitForm({
  txn,
  categories,
  onClose,
  onSave,
}: {
  txn: TransactionWithCategory;
  categories: Category[];
  onClose: () => void;
  onSave: (txn: TransactionWithCategory, parts: { categoryId: number; amount: number }[]) => Promise<boolean>;
}) {
  const t = useTranslations("manual.split");
  const tManual = useTranslations("manual");
  const tCat = useTranslations("categoriesSeeded");
  const locale = useLocale() as Locale;
  const total = Math.round(Math.abs(txn.chargedAmount) * 100);
  const [parts, setParts] = useState<Part[]>(() => initialParts(txn, total));
  const [saving, setSaving] = useState(false);

  const parentIds = new Set(categories.map((c) => c.parentId).filter((id) => id != null));
  const leaves = categories.filter((c) => !parentIds.has(c.id));
  const rest = total - parts.reduce((s, p) => s + cents(p.amount), 0);
  const picked = parts.map((p) => p.categoryId).filter((id) => id != null);
  const repeated = new Set(picked).size !== picked.length;
  const valid = rest === 0 && !repeated && parts.every((p) => p.categoryId != null && cents(p.amount) > 0);
  const money = (c: number) => formatCurrency(c / 100, "ILS", locale);
  const set = (key: number, patch: Partial<Part>) => setParts((ps) => ps.map((p) => (p.key === key ? { ...p, ...patch } : p)));

  const save = async (next: { categoryId: number; amount: number }[]) => {
    setSaving(true);
    const ok = await onSave(txn, next);
    setSaving(false);
    if (ok) onClose();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (valid) void save(parts.map((p) => ({ categoryId: p.categoryId!, amount: cents(p.amount) / 100 })));
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="flex items-baseline justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
        <bdi className="min-w-0 truncate text-[13px] font-medium">{transactionName(txn)}</bdi>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{money(total)}</span>
      </div>

      <ul className="space-y-2">
        {parts.map((p, i) => (
          <li key={p.key} className="flex items-center gap-2">
            <Select value={p.categoryId == null ? "" : String(p.categoryId)} onValueChange={(v) => v && set(p.key, { categoryId: Number(v) })}>
              <SelectTrigger className="min-w-0 flex-1" aria-label={t("part", { n: i + 1 })}>
                <SelectValue>
                  {(v: string) => {
                    const c = leaves.find((x) => String(x.id) === v);
                    return c ? (
                      <CategoryName category={c} name={translateCategoryName(c.name, tCat)} />
                    ) : (
                      <span className="text-muted-foreground">{t("pickCategory")}</span>
                    );
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {leaves.map((c) => (
                  <SelectItem key={c.id} value={String(c.id)}>
                    <CategoryName category={c} name={translateCategoryName(c.name, tCat)} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex h-9 w-28 shrink-0 items-center gap-1 rounded-md border border-input bg-background px-2.5 focus-within:ring-2 focus-within:ring-ring" dir="ltr">
              <span className="text-xs text-muted-foreground">₪</span>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min={0}
                value={p.amount}
                // With one amount left to type, offer it.
                placeholder={rest > 0 && cents(p.amount) === 0 ? fromCents(rest) : "0"}
                aria-label={`${tManual("amount")}, ${t("part", { n: i + 1 })}`}
                onChange={(e) => set(p.key, { amount: e.target.value })}
                onBlur={() => {
                  // Two parts: the other one is whatever this one leaves.
                  const other = parts.find((x) => x.key !== p.key);
                  if (parts.length === 2 && other && other.amount === "" && cents(p.amount) > 0 && cents(p.amount) < total) {
                    set(other.key, { amount: fromCents(total - cents(p.amount)) });
                  }
                }}
                className="w-full min-w-0 bg-transparent text-sm tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={parts.length <= 2}
              aria-label={t("removePart", { n: i + 1 })}
              onClick={() => setParts((ps) => ps.filter((x) => x.key !== p.key))}
            >
              <X />
            </Button>
          </li>
        ))}
      </ul>

      <div className="flex items-center justify-between gap-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={parts.length >= MAX_PARTS}
          onClick={() =>
            setParts((ps) => [
              ...ps,
              { key: Math.max(...ps.map((p) => p.key)) + 1, categoryId: null, amount: rest > 0 ? fromCents(rest) : "" },
            ])
          }
        >
          <Plus />
          {t("addPart")}
        </Button>
        <span
          aria-live="polite"
          className={cn(
            "flex items-center gap-1.5 text-[13px] tabular-nums",
            rest === 0 ? "text-primary" : rest < 0 ? "text-destructive" : "text-muted-foreground"
          )}
        >
          {rest === 0 ? <Check className="size-4" aria-hidden /> : null}
          {rest === 0 ? t("exact") : rest > 0 ? t("left", { amount: money(rest) }) : t("over", { amount: money(-rest) })}
        </span>
      </div>
      {repeated ? <p className="text-xs text-destructive">{t("sameCategory")}</p> : null}

      <DialogFooter className="sm:justify-between">
        {(txn.splits?.length ?? 0) > 1 ? (
          <Button type="button" variant="ghost" disabled={saving} onClick={() => void save([])}>
            {t("stop")}
          </Button>
        ) : (
          <span className="hidden sm:block" />
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={onClose}>
            {tManual("cancel")}
          </Button>
          <Button type="submit" disabled={saving || !valid}>
            {saving ? tManual("saving") : tManual("save")}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

function CategoryName({ category, name }: { category: Category; name: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="size-2.5 shrink-0 rounded-full" style={{ background: category.color }} aria-hidden />
      <span className="truncate">{name}</span>
    </span>
  );
}
