"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, ChevronDown, ChevronRight } from "lucide-react";
import type { Locale } from "@/i18n/routing";
import { bcpFor, formatWhole, parseLocalDate } from "@/components/home/home-format";
import type { HelpTopic } from "@/components/ui/help-tip";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { accountTailText } from "@/lib/account-tail";
import { getBreakdown } from "@/lib/api";
import type { BreakdownQuery, BreakdownRow } from "@/lib/breakdown-types";
import { formatCurrency } from "@/lib/formatters";
import { translateCategoryName, translateProviderName } from "@/lib/i18n-data";
import { cn } from "@/lib/utils";

/** One part of a number: what it is, how much, and what opening it shows. */
export interface BreakdownLine {
  key: string;
  label: string;
  amount: number;
  /** Shown instead of the amount: a range, a share, another currency. */
  text?: string;
  note?: string;
  swatch?: string;
  /** What this part is made of. */
  open?: BreakdownSource;
  href?: string;
  /** A total, set apart from the parts above it. */
  total?: boolean;
}

/** What opens when a number is pressed. */
export interface BreakdownSpec {
  title: string;
  amount: number;
  /** Shown instead of the amount. */
  text?: string;
  /** The field's own explanation, in full. */
  help?: HelpTopic;
  /** How it's worked out, in a sentence. */
  note?: string;
  lines?: BreakdownLine[];
  /** The lines add up to the number, so each shows its sign. */
  sum?: boolean;
  /** The transactions behind it: asked from the server, or already here. */
  rows?: BreakdownQuery | BreakdownRow[];
  /** What the rows are, when they aren't simply what the number adds up. */
  rowsTitle?: string;
  /** Whatever the rows don't explain of `total`: an account's balance before the first of them. */
  rest?: { label: string; total: number };
  /** Money in and out both: rows show their sign. */
  signed?: boolean;
  link?: { href: string; label: string };
}

/** A spec, or a function for one that's worked out only when asked for. */
export type BreakdownSource = BreakdownSpec | (() => BreakdownSpec);

/** Numbered, so each opens fresh: nothing scrolled, sorted or loaded for another number. */
interface Step {
  id: number;
  spec: BreakdownSpec;
  allAccounts: boolean;
}
let steps = 0;
const step = (source: BreakdownSource, allAccounts: boolean): Step => ({
  id: ++steps,
  spec: typeof source === "function" ? source() : source,
  allAccounts,
});

const BreakdownContext = createContext<(source: BreakdownSource, allAccounts: boolean) => void>(() => {});
const AllAccountsContext = createContext(false);

/** Around numbers that count every account, even while the totals are narrowed to some of them. */
export function AllAccounts({ children }: { children: ReactNode }) {
  return <AllAccountsContext.Provider value>{children}</AllAccountsContext.Provider>;
}

/** Opens the breakdown of a number. */
export function useBreakdown(): (source: BreakdownSource) => void {
  const show = useContext(BreakdownContext);
  const allAccounts = useContext(AllAccountsContext);
  return useCallback((source) => show(source, allAccounts), [show, allAccounts]);
}

/** The one sheet every number on every page opens. */
export function BreakdownProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  // Opening a part goes a step deeper; the way back is here. Kept while the sheet closes.
  const [stack, setStack] = useState<Step[]>([]);
  const show = useCallback((source: BreakdownSource, allAccounts: boolean) => {
    setStack([step(source, allAccounts)]);
    setOpen(true);
  }, []);
  const current = stack[stack.length - 1];

  return (
    <BreakdownContext.Provider value={show}>
      {children}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full gap-0 p-0 data-[side=right]:w-full sm:max-w-md!">
          {current ? (
            <Content
              key={current.id}
              spec={current.spec}
              allAccounts={current.allAccounts}
              onOpen={(source) => setStack((s) => [...s, step(source, current.allAccounts)])}
              onBack={stack.length > 1 ? () => setStack((s) => s.slice(0, -1)) : undefined}
              onLeave={() => setOpen(false)}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </BreakdownContext.Provider>
  );
}

const sign = (n: number, always = false) => (n < 0 ? "−" : always && n > 0 ? "+" : "");

function Content({
  spec,
  allAccounts,
  onOpen,
  onBack,
  onLeave,
}: {
  spec: BreakdownSpec;
  allAccounts: boolean;
  onOpen: (source: BreakdownSource) => void;
  onBack?: () => void;
  onLeave: () => void;
}) {
  const t = useTranslations("breakdown");
  const tHelp = useTranslations("help");
  const locale = useLocale() as Locale;
  const { lines = [], rows, link } = spec;
  const empty = lines.length === 0 && !rows;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-border px-5 pt-4 pb-5 sm:px-6">
        <div className="flex min-h-8 items-center gap-1.5 pe-9">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              aria-label={t("back")}
              className="-ms-2 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
            </button>
          ) : null}
          <SheetTitle className="min-w-0 text-[14px] leading-snug font-medium text-pretty text-muted-foreground">{spec.title}</SheetTitle>
        </div>
        <div data-breakdown-amount className="mt-2 font-serif text-[2.5rem] leading-none tracking-tight tabular-nums">
          <bdi dir="ltr">{spec.text ?? `${sign(spec.amount)}${formatWhole(spec.amount, locale)}`}</bdi>
        </div>
        {spec.help || spec.note ? (
          <SheetDescription className="mt-3 text-[13px] leading-relaxed text-pretty text-muted-foreground">
            {[spec.help ? tHelp(spec.help) : null, spec.note].filter(Boolean).join(" ")}
          </SheetDescription>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-6">
        {lines.length > 0 ? (
          <section>
            <SectionTitle>{t("parts")}</SectionTitle>
            <ul className="divide-y divide-border">
              {lines.map((line) => (
                <Line key={line.key} line={line} sum={spec.sum} onOpen={onOpen} onLeave={onLeave} />
              ))}
            </ul>
          </section>
        ) : null}
        {rows ? (
          <section className={cn(lines.length > 0 && "mt-6")}>
            {Array.isArray(rows) ? <Rows rows={rows} spec={spec} onLeave={onLeave} /> : <AskedRows query={rows} allAccounts={allAccounts} spec={spec} onLeave={onLeave} />}
          </section>
        ) : null}
        {empty ? <p className="text-[13px] text-muted-foreground">{t("nothing")}</p> : null}
        {link ? (
          <Link
            href={link.href}
            onClick={onLeave}
            className="mt-5 inline-flex items-center gap-1 rounded-sm text-[13px] font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {link.label}
            <ChevronRight className="size-3.5 rtl:rotate-180" aria-hidden />
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="mb-1 text-[12px] font-semibold text-muted-foreground">{children}</h3>;
}

function Line({
  line,
  sum,
  onOpen,
  onLeave,
}: {
  line: BreakdownLine;
  sum?: boolean;
  onOpen: (source: BreakdownSource) => void;
  onLeave: () => void;
}) {
  const locale = useLocale() as Locale;
  const { open, href } = line;
  const body = (
    <>
      {line.swatch ? <i className="size-2.5 shrink-0 rounded-[3px]" style={{ background: line.swatch }} aria-hidden /> : null}
      <span className="min-w-0 flex-1 text-start">
        <span className={cn("block text-pretty", line.total && "font-semibold")}>
          <bdi>{line.label}</bdi>
        </span>
        {line.note ? <span className="block text-xs text-pretty text-muted-foreground tabular-nums">{line.note}</span> : null}
      </span>
      <bdi dir="ltr" data-line={line.key} data-amount={line.amount} className={cn("shrink-0 tabular-nums", line.total ? "font-semibold" : "font-medium")}>
        {line.text ?? `${sign(line.amount, sum && !line.total)}${formatWhole(line.amount, locale)}`}
      </bdi>
      {/* Keeps the amounts in one column whether or not a line opens. */}
      <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground rtl:rotate-180", !open && !href && "invisible")} aria-hidden />
    </>
  );
  const row = "flex w-full items-center gap-2.5 py-2.5 text-[13.5px]";
  const pressable =
    "-mx-2 w-[calc(100%+1rem)] rounded-md px-2 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <li className={cn(line.total && "border-t-foreground/25")}>
      {open ? (
        <button type="button" onClick={() => onOpen(open)} className={cn(row, pressable)}>
          {body}
        </button>
      ) : href ? (
        <Link href={href} onClick={onLeave} className={cn(row, pressable)}>
          {body}
        </Link>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  );
}

function AskedRows({
  query,
  allAccounts,
  spec,
  onLeave,
}: {
  query: BreakdownQuery;
  allAccounts: boolean;
  spec: BreakdownSpec;
  onLeave: () => void;
}) {
  const t = useTranslations("breakdown");
  const { data, isLoading } = useQuery({
    queryKey: ["breakdown", query, allAccounts],
    queryFn: () => getBreakdown(query, allAccounts),
  });
  if (isLoading) {
    return (
      <div className="space-y-3 py-1">
        {[1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-9 w-full rounded-md" />
        ))}
      </div>
    );
  }
  if (!data) return <p className="text-[13px] text-muted-foreground">{t("failed")}</p>;
  return <Rows rows={data.rows} spec={spec} onLeave={onLeave} />;
}

type Order = "size" | "date" | "category";
const SHOWN = 30;

function Rows({ rows, spec, onLeave }: { rows: BreakdownRow[]; spec: BreakdownSpec; onLeave: () => void }) {
  const t = useTranslations("breakdown");
  const tCat = useTranslations("categoriesSeeded");
  const locale = useLocale() as Locale;
  const [order, setOrder] = useState<Order>(spec.rowsTitle ? "date" : "size");
  const [all, setAll] = useState(false);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const exact = (n: number) => `${sign(n)}${formatCurrency(n, "ILS", locale)}`;

  const sorted = useMemo(() => {
    const list = [...rows];
    return order === "date"
      ? list.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : b.id - a.id))
      : list.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  }, [rows, order]);

  const groups = useMemo(() => {
    const by = new Map<number | null, { id: number | null; name: string | null; color: string | null; total: number; rows: BreakdownRow[] }>();
    for (const r of sorted) {
      const g = by.get(r.categoryId) ?? { id: r.categoryId, name: r.categoryName, color: r.categoryColor, total: 0, rows: [] };
      g.total += r.amount;
      g.rows.push(r);
      by.set(r.categoryId, g);
    }
    return [...by.values()].sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  }, [sorted]);

  if (rows.length === 0 && !spec.rest) return <p className="text-[13px] text-muted-foreground">{t("noRows")}</p>;
  const orders: Order[] = groups.length > 1 ? ["size", "date", "category"] : ["size", "date"];
  const shown = all ? sorted : sorted.slice(0, SHOWN);

  return (
    <>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <SectionTitle>
          {spec.rowsTitle ? `${spec.rowsTitle}: ` : null}
          {t("count", { count: rows.length })}
          {" · "}
          <bdi dir="ltr" data-rows-total={total} className="tabular-nums">
            {exact(total)}
          </bdi>
        </SectionTitle>
        {rows.length > 1 ? (
          <Tabs value={order} onValueChange={(v) => setOrder(v as Order)}>
            <TabsList>
              {orders.map((o) => (
                <TabsTrigger key={o} value={o} className="px-2.5 text-xs">
                  {t(`by.${o}`)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : null}
      </div>
      {order === "category" ? (
        <ul className="divide-y divide-border">
          {groups.map((g) => (
            <Group
              key={g.id ?? "none"}
              name={g.name ? translateCategoryName(g.name, tCat) : t("uncategorized")}
              color={g.color}
              total={exact(g.total)}
              rows={g.rows}
              signed={spec.signed}
              onLeave={onLeave}
            />
          ))}
        </ul>
      ) : (
        <ul className="divide-y divide-border">
          {shown.map((r) => (
            <Row key={`${r.id}-${r.categoryId}`} row={r} signed={spec.signed} onLeave={onLeave} />
          ))}
        </ul>
      )}
      {order !== "category" && sorted.length > SHOWN && !all ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="mt-2 rounded-sm text-[13px] font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t("showAll", { count: sorted.length })}
        </button>
      ) : null}
      {spec.rest ? (
        <dl className="mt-3 border-t border-foreground/25 text-[13.5px]">
          <div className="flex justify-between gap-3 pt-2.5">
            <dt className="text-pretty">{spec.rest.label}</dt>
            <dd className="font-medium tabular-nums">
              <bdi dir="ltr">{exact(spec.rest.total - total)}</bdi>
            </dd>
          </div>
        </dl>
      ) : null}
    </>
  );
}

function Group({
  name,
  color,
  total,
  rows,
  signed,
  onLeave,
}: {
  name: string;
  color: string | null;
  total: string;
  rows: BreakdownRow[];
  signed?: boolean;
  onLeave: () => void;
}) {
  const t = useTranslations("breakdown");
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-md px-2 py-2.5 text-[13.5px] outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <i className="size-2.5 shrink-0 rounded-[3px]" style={{ background: color ?? "var(--muted-foreground)" }} aria-hidden />
        <span className="min-w-0 flex-1 text-start">
          <span className="block truncate font-medium">{name}</span>
          <span className="block text-xs text-muted-foreground">{t("count", { count: rows.length })}</span>
        </span>
        <bdi dir="ltr" className="shrink-0 font-semibold tabular-nums">
          {total}
        </bdi>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open ? (
        <ul className="divide-y divide-border ps-5 pb-1.5">
          {rows.map((r) => (
            <Row key={r.id} row={r} plain signed={signed} onLeave={onLeave} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Row({ row, plain, signed, onLeave }: { row: BreakdownRow; plain?: boolean; signed?: boolean; onLeave: () => void }) {
  const t = useTranslations("breakdown");
  const tCat = useTranslations("categoriesSeeded");
  const tBanks = useTranslations("banks");
  const locale = useLocale() as Locale;
  const d = parseLocalDate(row.day);
  const day = d.toLocaleDateString(bcpFor(locale), {
    day: "numeric",
    month: "short",
    ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  });
  const account = row.accountLabel || translateProviderName(row.provider, row.provider, tBanks);
  const tail = row.provider === "manual" ? null : accountTailText(row.accountNumber);
  const reason = row.reason ? t(`reason.${row.reason}`) : row.pending ? t("reason.pending") : null;
  // Under a category heading the category would only repeat itself; so would "no category" on a transfer.
  const category = plain || row.reason || row.categoryName === null ? null : translateCategoryName(row.categoryName, tCat);
  return (
    <li>
      <Link
        href={`/transactions?search=${encodeURIComponent(row.description)}`}
        onClick={onLeave}
        title={t("openRow")}
        className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2 text-[13px] outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
      >
        {plain ? null : (
          <span className="size-2 shrink-0 rounded-full" style={{ background: row.categoryColor ?? "var(--muted-foreground)" }} aria-hidden />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">
            <bdi>{row.description}</bdi>
          </span>
          <span className="block text-[11.5px] leading-snug text-pretty text-muted-foreground tabular-nums">
            {[
              day,
              category,
              [account, tail ? `\u2066${tail}\u2069` : null].filter(Boolean).join(" "),
              row.installmentNumber && row.installmentTotal ? t("installment", { n: row.installmentNumber, total: row.installmentTotal }) : null,
              row.spreadMonths && row.reason !== "spread" ? t("spreadOver", { count: row.spreadMonths }) : null,
              reason,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        <bdi dir="ltr" className={cn("shrink-0 font-medium tabular-nums", signed && row.amount > 0 && "text-primary")}>
          {sign(row.amount, signed)}
          {formatCurrency(row.amount, "ILS", locale)}
        </bdi>
      </Link>
    </li>
  );
}

/** The dotted line that says a number can be pressed. The same everywhere. */
export const AMOUNT_CUE =
  "underline decoration-dotted decoration-1 decoration-current/35 underline-offset-[0.22em] transition-colors";

/** A number that opens what it's made of. Without anything to show it's just the number. */
export function AmountButton({ of, children, className }: { of: BreakdownSource | null | undefined; children: ReactNode; className?: string }) {
  const t = useTranslations("breakdown");
  const open = useBreakdown();
  if (!of) return <>{children}</>;
  return (
    <button
      type="button"
      title={t("show")}
      aria-haspopup="dialog"
      onClick={(e) => {
        // Some sit inside a clickable row.
        e.preventDefault();
        e.stopPropagation();
        open(of);
      }}
      className={cn(
        "cursor-pointer rounded-sm text-start font-[inherit] tracking-[inherit] tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring",
        AMOUNT_CUE,
        "hover:decoration-current",
        className
      )}
    >
      {children}
    </button>
  );
}

/**
 * Makes a whole tile or row the button for its number. The parent is
 * `relative` and `group/amount`; a question mark in it needs `z-10`.
 */
export function AmountCover({ of, label, className }: { of: BreakdownSource; label: string; className?: string }) {
  const t = useTranslations("breakdown");
  const open = useBreakdown();
  return (
    <button
      type="button"
      title={t("show")}
      aria-haspopup="dialog"
      aria-label={`${label}: ${t("show")}`}
      onClick={() => open(of)}
      className={cn("absolute inset-0 cursor-pointer rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
    />
  );
}

/** For the number inside an `AmountCover` parent. */
export const COVERED_AMOUNT = cn(AMOUNT_CUE, "group-hover/amount:decoration-current");
