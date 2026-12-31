"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Check, ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/layout/app-shell";
import { useTransactionsBadge } from "@/components/layout/use-review-count";
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { getBudgets, getCash, getHome, getSettings } from "@/lib/api";
import { getAuthStatus } from "@/lib/auth-api";
import { cn } from "@/lib/utils";

type TaskKey = "accounts" | "balance" | "carry" | "budgets" | "auto" | "review" | "lock";

const TASK_LINKS: Record<TaskKey, string> = {
  accounts: "/settings/bank",
  balance: "/",
  carry: "/",
  budgets: "/budget",
  auto: "/settings/general",
  review: "/transactions?review=1",
  lock: "/settings/security",
};

const WEEKLY = ["sync", "review", "left"] as const;
const MONTHLY = ["align", "compare", "ahead", "save", "values"] as const;
const QUESTIONS = ["bankDiffers", "whatsIn", "devices", "byBill", "salary", "refund", "oneTime", "spread", "split", "cash", "savings", "pension", "file", "names", "transfers", "phone", "notify", "backup"] as const;

/** How to get the most out of the app: what to set up (with what's already done), a routine, and answers. */
export function GuidePage() {
  const t = useTranslations("guide");
  const home = useQuery({ queryKey: ["home"], queryFn: getHome });
  const cash = useQuery({ queryKey: ["cash"], queryFn: () => getCash() });
  const settings = useQuery({ queryKey: ["settings"], queryFn: getSettings });
  const budgets = useQuery({ queryKey: ["budgets"], queryFn: getBudgets });
  const auth = useQuery({ queryKey: ["auth-status"], queryFn: getAuthStatus });
  const reviewCount = useTransactionsBadge();

  const done: Record<TaskKey, boolean | undefined> = {
    accounts: home.data && (home.data.bankHealth?.length ?? 0) > 0,
    balance: cash.data && cash.data.left !== null && cash.data.withoutBalance.length === 0,
    carry: settings.data?.carryOver,
    budgets: budgets.data && settings.data && (budgets.data.length >= 3 || (settings.data.monthlyTarget ?? 0) > 0),
    auto: settings.data?.autoSyncEnabled,
    review: reviewCount == null ? undefined : reviewCount === 0,
    lock: auth.data?.enabled,
  };
  const tasks = Object.keys(TASK_LINKS) as TaskKey[];
  const loaded = tasks.every((k) => done[k] !== undefined);
  const count = tasks.filter((k) => done[k]).length;

  return (
    <>
      <PageHeader title={t("title")} />
      <div className="mx-auto max-w-4xl space-y-6 p-4 md:p-6 lg:p-8">
        <p className="max-w-2xl text-[15px] leading-relaxed text-muted-foreground">{t("intro")}</p>

        <section className="rounded-3xl border border-border bg-card p-5 sm:p-6 md:p-8">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl">{t("setup.title")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t("setup.subtitle")}</p>
            </div>
            {loaded ? (
              <span className="text-sm font-medium tabular-nums">{t("setup.progress", { done: count, total: tasks.length })}</span>
            ) : null}
          </div>
          <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-500"
              style={{ width: loaded ? `${(count / tasks.length) * 100}%` : 0 }}
            />
          </div>
          <ol className="mt-4 divide-y divide-border">
            {tasks.map((key, i) => (
              <li key={key}>
                <Link
                  href={TASK_LINKS[key]}
                  className="group -mx-2 flex items-center gap-4 rounded-lg px-2 py-3.5 outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    className={cn(
                      "grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums",
                      done[key] ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                    )}
                  >
                    {done[key] ? <Check className="size-4" aria-label={t("setup.done")} /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-medium">{t(`setup.${key}.title`)}</span>
                    <span className="mt-0.5 block text-[13px] leading-relaxed text-muted-foreground">{t(`setup.${key}.body`)}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" aria-hidden />
                </Link>
              </li>
            ))}
          </ol>
        </section>

        <div className="grid gap-6 md:grid-cols-2">
          <Routine title={t("weekly.title")} hint={t("weekly.hint")} items={WEEKLY.map((k) => ({ key: k, text: t(`weekly.${k}`) }))} />
          <Routine title={t("monthly.title")} hint={t("monthly.hint")} items={MONTHLY.map((k) => ({ key: k, text: t(`monthly.${k}`) }))} />
        </div>

        <section>
          <h2 className="mb-3 font-serif text-2xl">{t("questions.title")}</h2>
          <Accordion className="divide-y divide-border overflow-hidden rounded-3xl border border-border bg-card">
            {QUESTIONS.map((q) => (
              <AccordionItem key={q} value={q}>
                <AccordionHeader>
                  <AccordionTrigger className="sm:px-6">
                    <span className="text-[15px] font-medium">{t(`questions.${q}.q`)}</span>
                  </AccordionTrigger>
                </AccordionHeader>
                <AccordionPanel>
                  <p className="px-5 py-4 text-sm leading-relaxed text-muted-foreground sm:px-6">{t(`questions.${q}.a`)}</p>
                </AccordionPanel>
              </AccordionItem>
            ))}
          </Accordion>
        </section>
      </div>
    </>
  );
}

function Routine({ title, hint, items }: { title: string; hint: string; items: { key: string; text: string }[] }) {
  return (
    <section className="rounded-3xl border border-border bg-card p-5 sm:p-6">
      <h2 className="font-serif text-xl">{title}</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      <ul className="mt-4 space-y-3">
        {items.map((i) => (
          <li key={i.key} className="flex gap-3 text-sm leading-relaxed">
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
            {i.text}
          </li>
        ))}
      </ul>
    </section>
  );
}
