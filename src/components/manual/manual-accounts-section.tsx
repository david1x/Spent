"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Banknote, Landmark, Pencil, Plus } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import { Button } from "@/components/ui/button";
import { listManualAccounts } from "@/lib/api";
import { formatCurrency } from "@/lib/formatters";
import type { ManualAccount } from "@/lib/types";
import type { Locale } from "@/i18n/routing";
import { ManualAccountDialog } from "./manual-account-dialog";

/** Cash wallets and other accounts the user keeps by hand, with what's in each. */
export function ManualAccountsSection() {
  const t = useTranslations("manual.accounts");
  const locale = useLocale() as Locale;
  const { readOnly } = useAccess();
  const { data = [] } = useQuery({ queryKey: ["accounts"], queryFn: listManualAccounts });
  const [editing, setEditing] = useState<ManualAccount | "new" | null>(null);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{t("title")}</h3>
          <p className="mt-0.5 max-w-prose text-xs text-muted-foreground text-pretty">{t("description")}</p>
        </div>
        {readOnly ? null : (
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing("new")}>
            <Plus className="h-3.5 w-3.5" />
            {t("add")}
          </Button>
        )}
      </div>
      {data.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
          {t("empty")}
        </div>
      ) : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border bg-card">
          {data.map((a) => {
            const Icon = a.isCash ? Banknote : Landmark;
            return (
              <li key={a.id} className="flex items-center gap-3 px-4 py-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-primary/12 text-primary">
                  <Icon className="size-4.5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    <bdi>{a.label}</bdi>
                  </div>
                  <div className="mt-0.5 truncate text-xs text-muted-foreground tabular-nums">
                    {t("summary", { count: a.transactionCount, amount: formatCurrency(a.openingBalance, "ILS", locale) })}
                  </div>
                </div>
                <span className="shrink-0 text-sm font-semibold tabular-nums">
                  <bdi dir="ltr">{formatCurrency(a.balance, "ILS", locale)}</bdi>
                </span>
                {readOnly ? null : (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${t("editTitle")}: ${a.label}`}
                    title={t("editTitle")}
                    onClick={() => setEditing(a)}
                  >
                    <Pencil />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ManualAccountDialog
        open={editing !== null}
        account={editing === "new" ? null : editing}
        onClose={() => setEditing(null)}
      />
    </section>
  );
}
