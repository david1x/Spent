"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDown, ChevronDown, ChevronUp, Wallet } from "lucide-react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { categoryIconFor } from "@/components/home/category-icon";
import { AccountMark, getAccountDisplayLabel } from "@/components/transactions/transaction-source-cell";
import { createManualTransaction, getCategories, getCategoryUsage, listIntegrations, updateManualTransaction } from "@/lib/api";
import { formatCurrency } from "@/lib/formatters";
import { translateCategoryName, translateProviderName } from "@/lib/i18n-data";
import { toISODay } from "@/lib/period";
import {
  BANK_PROVIDERS,
  MANUAL_PROVIDER,
  type Category,
  type Integration,
  type ManualTransactionType,
  type TransactionWithCategory,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { getActiveWorkspaceIdSync } from "@/lib/workspace-store";
import type { Locale } from "@/i18n/routing";
import { FormError, ManualAccountDialog } from "./manual-account-dialog";
import type { QuickAddRequest } from "./quick-add";
import { useManualError } from "./use-manual-error";
import { HelpTip, type HelpTopic } from "@/components/ui/help-tip";

const TYPES: ManualTransactionType[] = ["expense", "income", "transfer"];
/** Two rows of four, with the last tile opening the rest. */
const SHOWN_CATEGORIES = 7;
const NEW_WALLET = "new-wallet";

interface AccountOption {
  key: string;
  credentialId: number;
  accountNumber: string;
  provider: string;
  label: string;
  isCard: boolean;
  /** Savings or investments: money only moves in and out, nothing is spent there. */
  isAsset: boolean;
}

const accountKey = (credentialId: number, accountNumber: string) => `${credentialId}|${accountNumber}`;

function accountOptions(integrations: Integration[]): AccountOption[] {
  return integrations.flatMap((i) => {
    const info = BANK_PROVIDERS.find((b) => b.id === i.provider);
    const accounts = i.accounts.length > 0 && !info?.manual ? i.accounts : [{ accountNumber: "" }];
    return accounts.map((a) => ({
      key: accountKey(i.id, a.accountNumber),
      credentialId: i.id,
      accountNumber: a.accountNumber,
      provider: i.provider,
      label: i.label,
      isCard: info?.kind === "card",
      isAsset: i.isAsset,
    }));
  });
}

/** The account used last time, per workspace, so adding stays quick. */
const lastAccountKey = () => `spent.quickAdd.account.${getActiveWorkspaceIdSync() ?? 0}`;

function readLastAccount(): string | null {
  try {
    return window.localStorage.getItem(lastAccountKey());
  } catch {
    return null;
  }
}

function rememberAccount(key: string): void {
  try {
    window.localStorage.setItem(lastAccountKey(), key);
  } catch {
    // Private browsing: it just won't be remembered.
  }
}

export function TransactionDialog({
  open,
  request,
  onClose,
}: {
  open: boolean;
  request: QuickAddRequest;
  onClose: () => void;
}) {
  const t = useTranslations("manual");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[94dvh] gap-0 overflow-y-auto p-0 sm:max-w-md">
        <DialogHeader className="px-5 pt-5 pe-12">
          <DialogTitle>{request.edit ? t("editTransaction") : t("addTransaction")}</DialogTitle>
          <DialogDescription className={cn(request.edit && "sr-only")}>{t("dialogHint")}</DialogDescription>
        </DialogHeader>
        {open ? <TransactionForm request={request} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** Most used first, the rest as they come. */
function byUse(categories: Category[], usage: number[]): Category[] {
  const rank = (c: Category) => {
    const i = usage.indexOf(c.id);
    return i < 0 ? usage.length : i;
  };
  return [...categories].sort((a, b) => rank(a) - rank(b));
}

/** The two ends of a transfer being edited; the row itself may be either one. */
function transferEnds(txn: TransactionWithCategory): { from: number | null; to: number | null } {
  const own = txn.credentialId ?? null;
  const other = txn.transfer?.credentialId ?? null;
  return txn.chargedAmount < 0 ? { from: own, to: other } : { from: other, to: own };
}

function TransactionForm({ request, onClose }: { request: QuickAddRequest; onClose: () => void }) {
  const t = useTranslations("manual");
  const tErr = useTranslations("manual.errors");
  const tCat = useTranslations("categoriesSeeded");
  const locale = useLocale() as Locale;
  const messageFor = useManualError();
  const queryClient = useQueryClient();
  const edit = request.edit;
  const ends = edit?.kind === "transfer" ? transferEnds(edit) : null;

  const [type, setType] = useState<ManualTransactionType>(edit?.kind ?? request.type ?? "expense");
  const [amount, setAmount] = useState(edit ? String(Math.abs(edit.chargedAmount)) : "");
  const [categoryId, setCategoryId] = useState<number | null>(edit?.categoryId ?? request.categoryId ?? null);
  const [date, setDate] = useState(toISODay(edit ? new Date(edit.date) : new Date()));
  const [description, setDescription] = useState(edit && !edit.autoDescription ? edit.description : "");
  const [note, setNote] = useState(edit?.note ?? "");
  // Null until the user picks: the default depends on accounts still loading.
  const [pickedFrom, setPickedFrom] = useState<string | null>(null);
  const [pickedTo, setPickedTo] = useState<string | null>(null);
  const [walletFor, setWalletFor] = useState<"from" | "to" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const integrations = useQuery({ queryKey: ["integrations"], queryFn: listIntegrations });
  const kind = type === "income" ? "income" : "expense";
  const categories = useQuery({ queryKey: ["categories", kind], queryFn: () => getCategories(kind) });

  const usage = useQuery({ queryKey: ["categories", "usage"], queryFn: getCategoryUsage });

  const options = accountOptions(integrations.data ?? []);
  // Money moves between bank accounts and wallets; a card is paid by its bill.
  const usable = type === "transfer" ? options.filter((o) => !o.isCard) : options.filter((o) => !o.isAsset);
  const byCredential = (id: number | null | undefined, number?: string) =>
    usable.find((o) => o.credentialId === id && (number === undefined || o.accountNumber === number || o.accountNumber === "")) ??
    usable.find((o) => o.credentialId === id);

  const wallet = usable.find((o) => o.provider === MANUAL_PROVIDER && !o.isAsset);
  const from =
    usable.find((o) => o.key === pickedFrom) ??
    (edit ? byCredential(ends ? ends.from : edit.credentialId, ends ? undefined : edit.accountNumber) : undefined) ??
    (type === "transfer" ? usable.find((o) => o.provider !== MANUAL_PROVIDER) : undefined) ??
    usable.find((o) => o.key === readLastAccount()) ??
    wallet ??
    usable[0];
  const to =
    usable.find((o) => o.key === pickedTo) ??
    (ends ? byCredential(ends.to) : undefined) ??
    [wallet, ...usable].find((o) => o && o.key !== from?.key);

  const today = toISODay(new Date());
  const now = new Date();
  const yesterday = toISODay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const categoryName = (c: Category | undefined) => (c ? translateCategoryName(c.name, tCat) : null);

  const save = async (another: boolean) => {
    const value = Number(amount);
    if (amount.trim() === "" || !Number.isFinite(value) || value <= 0) {
      setError(tErr("invalidAmount"));
      return;
    }
    if (!from || (type === "transfer" && !to)) {
      setError(tErr("invalidAccount"));
      return;
    }
    const typed = description.trim();
    const category = categories.data?.find((c) => c.id === categoryId);
    const standIn =
      type === "transfer"
        ? t("transferTo", { account: to?.label ?? "" })
        : (categoryName(category) ?? t(type === "income" ? "typeIncome" : "typeExpense"));
    setBusy(true);
    setError(null);
    try {
      const input = {
        type,
        amount: value,
        date,
        credentialId: from.credentialId,
        accountNumber: from.accountNumber,
        ...(type === "transfer" && to ? { toCredentialId: to.credentialId, toAccountNumber: to.accountNumber } : {}),
        categoryId: type === "transfer" ? null : (category?.id ?? null),
        description: typed || standIn,
        autoDescription: typed === "",
        note: note.trim() || null,
      };
      if (edit) await updateManualTransaction(edit.id, input);
      else await createManualTransaction(input);
      if (type !== "transfer") rememberAccount(from.key);
      void queryClient.invalidateQueries();
      const shown = formatCurrency(value, "ILS", locale);
      toast.success(
        edit
          ? t("updated")
          : t(type === "expense" ? "savedExpense" : type === "income" ? "savedIncome" : "savedTransfer", { amount: shown })
      );
      if (!another) return onClose();
      // Same day, account and type; the next purchase differs in the rest.
      setAmount("");
      setCategoryId(null);
      setDescription("");
      setNote("");
      document.getElementById("quick-amount")?.focus();
    } catch (err) {
      setError(messageFor(err));
    }
    setBusy(false);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) void save(false);
  };

  const noAccounts = integrations.isSuccess && options.length === 0;
  const walletDialog = (
    <ManualAccountDialog
      open={walletFor !== null}
      onClose={() => setWalletFor(null)}
      onCreated={(id) => (walletFor === "to" ? setPickedTo : setPickedFrom)(accountKey(id, ""))}
    />
  );

  if (noAccounts) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 pt-6 pb-8 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-primary/12 text-primary">
          <Wallet className="size-6" aria-hidden />
        </span>
        <div>
          <p className="text-base font-medium">{t("noAccountsTitle")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("noAccountsBody")}</p>
        </div>
        <Button onClick={() => setWalletFor("from")}>{t("createWallet")}</Button>
        {walletDialog}
      </div>
    );
  }

  const oneSided = type === "transfer" && usable.length < 2;

  return (
    <form onSubmit={submit}>
      <div className="space-y-5 px-5 pt-4 pb-5">
        <div role="radiogroup" aria-label={t("typeLabel")} className="grid grid-cols-3 rounded-lg bg-muted p-1">
          {TYPES.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={type === option}
              onClick={() => {
                if (option === type) return;
                setType(option);
                setCategoryId(null);
                setError(null);
              }}
              className={cn(
                "h-9 rounded-md text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                type === option ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t(option === "expense" ? "typeExpense" : option === "income" ? "typeIncome" : "typeTransfer")}
            </button>
          ))}
        </div>

        <label className="flex items-baseline justify-center gap-1.5 border-b-2 border-border pb-2 transition-colors focus-within:border-primary" dir="ltr">
          <span className="text-2xl text-muted-foreground">₪</span>
          <input
            id="quick-amount"
            type="number"
            inputMode="decimal"
            step="any"
            min={0}
            autoFocus
            value={amount}
            placeholder="0"
            aria-label={t("amount")}
            onChange={(e) => {
              setAmount(e.target.value);
              setError(null);
            }}
            style={{ width: `${Math.max(2, amount.length + 1)}ch` }}
            className={cn(
              "max-w-[80%] bg-transparent text-[2.75rem] leading-none font-semibold tabular-nums outline-none [appearance:textfield] placeholder:text-muted-foreground/50 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
              type === "income" && "text-primary"
            )}
          />
        </label>

        {type === "transfer" ? null : (
          <CategoryPicker
            categories={byUse(categories.data ?? [], usage.data ?? [])}
            value={categoryId}
            onChange={setCategoryId}
            nameOf={(c) => categoryName(c) ?? c.name}
          />
        )}

        {type === "transfer" ? (
          <div className="space-y-2">
            <Field label={t("fromAccount")} help="transferFrom">
              <AccountSelect options={usable} value={from} onChange={setPickedFrom} onNewWallet={() => setWalletFor("from")} />
            </Field>
            <ArrowDown className="mx-auto size-4 text-muted-foreground" aria-hidden />
            <Field label={t("toAccount")} help="transferTo">
              <AccountSelect
                options={usable.filter((o) => o.key !== from?.key)}
                value={to}
                onChange={setPickedTo}
                onNewWallet={() => setWalletFor("to")}
              />
            </Field>
            {oneSided ? <p className="text-xs text-muted-foreground">{t("transferNeedsTwo")}</p> : null}
          </div>
        ) : (
          <Field label={t("account")} help="txnAccount">
            <AccountSelect options={usable} value={from} onChange={setPickedFrom} onNewWallet={() => setWalletFor("from")} />
            {!edit && from && from.provider !== MANUAL_PROVIDER ? (
              <p className="text-xs text-muted-foreground">{from.isCard ? t("cardHint") : t("bankHint")}</p>
            ) : null}
          </Field>
        )}

        <Field label={t("date")} help="txnDate" htmlFor="quick-date">
          <div className="flex gap-2">
            {[
              { day: today, label: t("today") },
              { day: yesterday, label: t("yesterday") },
            ].map((d) => (
              <button
                key={d.day}
                type="button"
                aria-pressed={date === d.day}
                onClick={() => setDate(d.day)}
                className={cn(
                  "h-9 shrink-0 rounded-md border px-3 text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                  date === d.day ? "border-primary bg-primary/10 font-medium text-foreground" : "border-input text-muted-foreground hover:bg-muted"
                )}
              >
                {d.label}
              </button>
            ))}
            <Input id="quick-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="min-w-0 flex-1" />
          </div>
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("description")} help="txnDescription" htmlFor="quick-description">
            <Input
              id="quick-description"
              value={description}
              maxLength={120}
              placeholder={t("descriptionOptional")}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <Field label={t("note")} help="txnNote" htmlFor="quick-note">
            <Input
              id="quick-note"
              value={note}
              maxLength={1000}
              placeholder={t("descriptionOptional")}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </div>

        {error ? <FormError message={error} /> : null}
      </div>

      <div className="sticky bottom-0 flex items-center gap-2 border-t border-border bg-popover px-5 py-3.5">
        <Button type="submit" className="h-11 flex-1 text-[15px]" disabled={busy || oneSided}>
          {busy ? t("saving") : t("save")}
        </Button>
        {edit ? null : (
          <Button type="button" variant="outline" className="h-11" disabled={busy || oneSided} onClick={() => void save(true)}>
            {t("saveAndNew")}
          </Button>
        )}
      </div>
      {walletDialog}
    </form>
  );
}

function Field({ label, help, htmlFor, children }: { label: string; help: HelpTopic; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={htmlFor} className="text-xs text-muted-foreground">
          {label}
        </Label>
        <HelpTip topic={help} />
      </div>
      {children}
    </div>
  );
}

function CategoryPicker({
  categories,
  value,
  onChange,
  nameOf,
}: {
  categories: Category[];
  value: number | null;
  onChange: (id: number | null) => void;
  nameOf: (c: Category) => string;
}) {
  const t = useTranslations("manual");
  const [showAll, setShowAll] = useState(false);
  // A parent only groups its subcategories; money goes in one of those.
  const parents = new Set(categories.map((c) => c.parentId).filter((id) => id != null));
  const leaves = categories.filter((c) => !parents.has(c.id));
  const head = leaves.slice(0, SHOWN_CATEGORIES);
  const picked = leaves.find((c) => c.id === value);
  if (picked && !head.includes(picked)) head[head.length - 1] = picked;
  const folds = leaves.length > SHOWN_CATEGORIES + 1;
  const shown = showAll || !folds ? leaves : head;

  return (
    <div role="group" aria-label={t("category")} className="grid grid-cols-4 gap-1.5">
      {shown.map((c) => {
        const Icon = categoryIconFor(c.icon);
        const on = c.id === value;
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? null : c.id)}
            className={cn(
              "flex min-w-0 flex-col items-center gap-1.5 rounded-xl px-1 py-2 text-[11.5px] leading-tight outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
              on ? "bg-muted font-semibold ring-2 ring-primary" : "text-muted-foreground hover:bg-muted/70"
            )}
          >
            <span
              className="flex size-10 items-center justify-center rounded-full"
              style={{ background: `color-mix(in oklab, ${c.color} ${on ? 100 : 26}%, var(--card))` }}
            >
              <Icon
                className="size-5"
                style={{ color: on ? "white" : `color-mix(in oklab, ${c.color} 72%, var(--foreground))` }}
                aria-hidden
              />
            </span>
            <span className="line-clamp-2 w-full text-center text-pretty">{nameOf(c)}</span>
          </button>
        );
      })}
      {folds ? (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          aria-expanded={showAll}
          className="flex flex-col items-center gap-1.5 rounded-xl px-1 py-2 text-[11.5px] text-muted-foreground outline-none transition-colors hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span className="flex size-10 items-center justify-center rounded-full border border-dashed border-foreground/25">
            {showAll ? <ChevronUp className="size-5" aria-hidden /> : <ChevronDown className="size-5" aria-hidden />}
          </span>
          {showAll ? t("fewerCategories") : t("moreCategories")}
        </button>
      ) : null}
    </div>
  );
}

function AccountSelect({
  options,
  value,
  onChange,
  onNewWallet,
}: {
  options: AccountOption[];
  value: AccountOption | undefined;
  onChange: (key: string) => void;
  onNewWallet: () => void;
}) {
  const t = useTranslations("manual");
  const tBanks = useTranslations("banks");
  const nameOf = (o: AccountOption) =>
    getAccountDisplayLabel(
      translateProviderName(o.provider, BANK_PROVIDERS.find((b) => b.id === o.provider)?.name ?? o.provider, tBanks),
      o.label
    ).primary;
  return (
    <Select
      value={value?.key ?? ""}
      onValueChange={(v) => {
        if (v === NEW_WALLET) onNewWallet();
        else if (v) onChange(v);
      }}
    >
      <SelectTrigger className="w-full">
        <SelectValue>
          {() =>
            value ? (
              <AccountMark provider={value.provider} accountLabel={nameOf(value)} accountNumber={value.accountNumber} />
            ) : (
              <span className="text-muted-foreground">{t("pickAccount")}</span>
            )
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.key} value={o.key}>
            <AccountMark provider={o.provider} accountLabel={nameOf(o)} accountNumber={o.accountNumber} />
          </SelectItem>
        ))}
        <SelectItem value={NEW_WALLET}>
          <span className="flex items-center gap-2 text-primary">
            <Wallet className="size-4" aria-hidden />
            {t("newWallet")}
          </span>
        </SelectItem>
      </SelectContent>
    </Select>
  );
}
