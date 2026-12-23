"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";
import type { ManualTransactionType, TransactionWithCategory } from "@/lib/types";
import { TransactionDialog } from "./transaction-dialog";

export interface QuickAddRequest {
  type?: ManualTransactionType;
  categoryId?: number;
  /** An existing transaction the user typed in, to change it. */
  edit?: TransactionWithCategory;
}

const QuickAddContext = createContext<(request?: QuickAddRequest) => void>(() => undefined);

/** Opens the add (or edit) transaction dialog from anywhere in the app. */
export function useQuickAdd() {
  return useContext(QuickAddContext);
}

/** Holds the one add-transaction dialog, and the phone's floating "+" button. */
export function QuickAddProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("manual");
  const { readOnly } = useAccess();
  const [state, setState] = useState<{ open: boolean; key: number; request: QuickAddRequest }>({
    open: false,
    key: 0,
    request: {},
  });
  const openDialog = useCallback(
    (request: QuickAddRequest = {}) => setState((s) => ({ open: true, key: s.key + 1, request })),
    []
  );
  // The installed app's "add" shortcut (src/app/app.webmanifest) opens /?add=1.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (readOnly || url.searchParams.get("add") !== "1") return;
    const frame = requestAnimationFrame(() => {
      url.searchParams.delete("add");
      window.history.replaceState(window.history.state, "", url);
      openDialog();
    });
    return () => cancelAnimationFrame(frame);
  }, [readOnly, openDialog]);
  const value = useMemo(() => (readOnly ? () => undefined : openDialog), [readOnly, openDialog]);

  return (
    <QuickAddContext.Provider value={value}>
      {children}
      {readOnly ? null : (
        <>
          <button
            type="button"
            onClick={() => openDialog()}
            aria-label={t("addTransaction")}
            // Makes way for the bar that shows while rows are selected.
            className="fixed end-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_6px_20px_-4px_color-mix(in_oklab,var(--primary)_60%,transparent)] outline-none transition-transform active:scale-95 focus-visible:ring-3 focus-visible:ring-ring/50 lg:hidden [body:has([data-bulk-bar])_&]:hidden"
          >
            <Plus className="size-7" strokeWidth={2.2} aria-hidden />
          </button>
          <TransactionDialog
            key={state.key}
            open={state.open}
            request={state.request}
            onClose={() => setState((s) => ({ ...s, open: false }))}
          />
        </>
      )}
    </QuickAddContext.Provider>
  );
}

/** The header's "+ Add" button on wide screens; phones have the floating one. */
export function QuickAddButton() {
  const t = useTranslations("manual");
  const { readOnly } = useAccess();
  const openDialog = useQuickAdd();
  if (readOnly) return null;
  return (
    <Button size="sm" className="hidden gap-1.5 lg:inline-flex" onClick={() => openDialog()} title={t("addTransaction")}>
      <Plus aria-hidden />
      {t("add")}
    </Button>
  );
}
