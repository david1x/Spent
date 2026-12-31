"use client";

import { useAccess } from "@/components/access-provider";
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "@/lib/toast";
import {
  ArrowUpRight,
  CircleCheck,
  Clock,
  Loader2,
  RotateCcw,
  Sparkle,
  X,
} from "lucide-react";
import type { Locale } from "@/i18n/routing";
import { insightGroup, type Insight, type InsightGroup, type InsightLink } from "@/lib/insights-types";
import {
  restoreHiddenInsights,
  sendInsightFeedback,
  setTransactionOneTime,
  summarizeInsights,
  type InsightFeedbackAction,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import { CardShell } from "@/components/home/card-shell";
import { cn } from "@/lib/utils";
import { insightText, isolate, money } from "./insight-format";
import { InsightBars, InsightIcon } from "./insight-visual";

/** Visible before "Show more"; research on alert fatigue puts the limit around five. */
const VISIBLE = 5;

const GROUP_ORDER: InsightGroup[] = ["now", "ahead", "habit", "good"];

/**
 * The strongest finding of each kind first, then the rest by weight, so what's
 * coming or a habit isn't buried under this week's alerts.
 */
function mixed(feed: Insight[]): Insight[] {
  const first = GROUP_ORDER.flatMap((g) => feed.find((i) => insightGroup(i) === g) ?? []);
  return [...first, ...feed.filter((i) => !first.includes(i))];
}

export function linkHref(link: InsightLink | undefined): string | null {
  if (!link) return null;
  if (link.page) return `/${link.page}`;
  if (link.anchor) return `#${link.anchor}`;
  const sp = new URLSearchParams();
  if (link.search) sp.set("search", link.search);
  if (link.categoryId) sp.set("category", String(link.categoryId));
  if (link.from && link.to) {
    sp.set("from", link.from);
    sp.set("to", link.to);
  }
  const q = sp.toString();
  return q ? `/transactions?${q}` : null;
}

export function InsightFeed({
  feed,
  hiddenCount,
  aiProvider,
}: {
  feed: Insight[];
  hiddenCount: number;
  aiProvider: "claude" | "ollama" | null;
}) {
  const t = useTranslations("insights");
  const { readOnly } = useAccess();
  const [expanded, setExpanded] = useState(false);
  const queryClient = useQueryClient();
  const [group, setGroup] = useState<InsightGroup | null>(null);
  const groups = GROUP_ORDER.filter((g) => feed.some((i) => insightGroup(i) === g));
  // The picked kind can empty out when its last finding is dismissed.
  const picked = group !== null && groups.includes(group) ? group : null;
  const list = picked ? feed.filter((i) => insightGroup(i) === picked) : mixed(feed);
  const shown = expanded ? list : list.slice(0, VISIBLE);

  const feedback = useMutation({
    mutationFn: (v: { key: string; action: InsightFeedbackAction; days?: number }) =>
      sendInsightFeedback(v.key, v.action, v.days),
    onSuccess: (_d, v) => {
      queryClient.invalidateQueries({ queryKey: ["insights"] });
      toast.success(t(`toast.${v.action}` as "toast.dismissed"));
    },
    onError: () => toast.error(t("toast.failed")),
  });
  const oneTime = useMutation({
    mutationFn: (v: { insightId: string; id: number }) => setTransactionOneTime(v.id, true),
    onSuccess: (_d, v) => {
      // Averages, budgets and Home all learn from it, not just this page.
      queryClient.invalidateQueries();
      toast.success(t("toast.oneTime"), {
        action: {
          label: t("toast.undo"),
          onClick: () => void setTransactionOneTime(v.id, false).then(() => queryClient.invalidateQueries()),
        },
      });
    },
    onError: () => toast.error(t("toast.failed")),
  });
  const restore = useMutation({
    mutationFn: restoreHiddenInsights,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["insights"] }),
  });

  return (
    <CardShell label={t("feed.label")} help="insights" action={feed.length > 0 ? t("feed.count", { count: feed.length }) : undefined}>
      {aiProvider && !readOnly ? <AiSummary provider={aiProvider} /> : null}
      {groups.length > 1 ? (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {[null, ...groups].map((g) => (
            <button
              key={g ?? "all"}
              type="button"
              aria-pressed={picked === g}
              onClick={() => setGroup(g)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                picked === g ? "bg-foreground text-background" : "bg-muted text-foreground/70 hover:bg-secondary hover:text-foreground"
              )}
            >
              {t(g ? `group.${g}` : "group.all")}
              <span className="tabular-nums opacity-70">{g ? feed.filter((i) => insightGroup(i) === g).length : feed.length}</span>
            </button>
          ))}
        </div>
      ) : null}
      {feed.length === 0 ? (
        <div className="flex items-center gap-2.5 py-2 text-[13px] text-muted-foreground">
          <CircleCheck className="size-4 text-[var(--status-on-track)]" aria-hidden />
          {t("feed.empty")}
        </div>
      ) : (
        <ul className="-mx-2 divide-y divide-border">
          {shown.map((insight) => (
            <FeedItem
              key={insight.id}
              insight={insight}
              busy={
                (feedback.isPending && feedback.variables?.key === insight.id) ||
                (oneTime.isPending && oneTime.variables?.insightId === insight.id)
              }
              readOnly={readOnly}
              onOneTime={(id) => oneTime.mutate({ insightId: insight.id, id })}
              onAction={(action, key, days) => feedback.mutate({ key: key ?? insight.id, action, days })}
            />
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-muted-foreground">
        {list.length > VISIBLE ? (
          <button
            type="button"
            className="rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setExpanded((e) => !e)}
          >
            {expanded ? t("feed.showLess") : t("feed.showMore", { count: list.length - VISIBLE })}
          </button>
        ) : (
          <span />
        )}
        {hiddenCount > 0 && !readOnly ? (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => restore.mutate()}
            disabled={restore.isPending}
          >
            <RotateCcw className="size-3.5" aria-hidden />
            {t("feed.hidden", { count: hiddenCount })}
          </button>
        ) : null}
      </div>
    </CardShell>
  );
}

function FeedItem({
  insight,
  busy,
  readOnly,
  onOneTime,
  onAction,
}: {
  insight: Insight;
  busy: boolean;
  /** A viewer can follow the link, not snooze or dismiss the owner's feed. */
  readOnly: boolean;
  /** Marks the charge behind the finding as one-time. */
  onOneTime: (transactionId: number) => void;
  onAction: (action: InsightFeedbackAction, key?: string, days?: number) => void;
}) {
  const t = useTranslations("insights");
  const tCat = useTranslations("categoriesSeeded");
  const locale = useLocale() as Locale;
  const { title, detail } = insightText(insight, t, tCat, locale);
  const href = linkHref(insight.link);

  return (
    <li className={cn("group flex gap-3 rounded-lg px-2 py-3", busy && "opacity-50")}>
      <InsightIcon insight={insight} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-48 flex-1">
            <div className="text-[14px] font-medium leading-snug text-pretty">{title}</div>
            <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground text-pretty">{detail}</p>
          </div>
          {insight.spark ? <InsightBars spark={insight.spark} /> : null}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-1">
          {href ? (
            <Link
              href={href}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] font-medium text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              {insight.link?.page ? t("feed.openSavings") : insight.link?.anchor ? t("feed.jump") : t("feed.showTransactions")}
              <ArrowUpRight className="size-3.5 rtl:-scale-x-100" aria-hidden />
            </Link>
          ) : null}
          {readOnly ? null : (
            <>
          {insight.oneTime ? (
            <ActionButton onClick={() => onOneTime(insight.oneTime!.id)} icon={<Sparkle className="size-3.5" aria-hidden />}>
              {insight.type === "large_charge"
                ? t("feed.oneTime")
                : t("feed.oneTimeNamed", {
                    merchant: isolate(insight.oneTime.merchant),
                    amount: money(insight.oneTime.amount, locale),
                  })}
            </ActionButton>
          ) : null}
          {insight.feedback ? (
            <ActionButton onClick={() => onAction(insight.feedback!.action, insight.feedback!.key)}>
              {t(`feed.${insight.feedback.action}` as "feed.not_recurring")}
            </ActionButton>
          ) : null}
          <ActionButton onClick={() => onAction("snoozed", undefined, 7)} icon={<Clock className="size-3.5" aria-hidden />}>
            {t("feed.snooze")}
          </ActionButton>
          <ActionButton onClick={() => onAction("dismissed")} icon={<X className="size-3.5" aria-hidden />}>
            {t("feed.dismiss")}
          </ActionButton>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function ActionButton({ children, onClick, icon }: { children: React.ReactNode; onClick: () => void; icon?: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      {icon}
      {children}
    </button>
  );
}

/**
 * Optional wording by the connected AI. Only the figures on this page are
 * sent; with Ollama nothing leaves the computer.
 */
function AiSummary({ provider }: { provider: "claude" | "ollama" }) {
  const t = useTranslations("insights");
  const locale = useLocale();
  const summary = useMutation({ mutationFn: () => summarizeInsights(locale) });
  const providerName = provider === "claude" ? "Claude" : t("ai.localModel");

  return (
    <div className="mb-3 rounded-lg border border-border bg-muted/40 p-3.5">
      {summary.data ? (
        <>
          <div className="mb-1.5 text-[11px] font-semibold text-muted-foreground uppercase ltr:tracking-[0.09em]">
            {t("ai.writtenBy", { provider: providerName })}
          </div>
          <div className="space-y-1 text-[13.5px] leading-relaxed whitespace-pre-line">{summary.data.text}</div>
          <button
            type="button"
            onClick={() => summary.mutate()}
            disabled={summary.isPending}
            className="mt-2 inline-flex items-center gap-1.5 rounded-sm text-[12px] text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {summary.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <RotateCcw className="size-3.5" aria-hidden />}
            {t("ai.again")}
          </button>
        </>
      ) : (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[12.5px] text-muted-foreground">
            {provider === "claude" ? t("ai.privacyClaude") : t("ai.privacyLocal")}
          </p>
          <Button size="sm" variant="outline" className="shrink-0" onClick={() => summary.mutate()} disabled={summary.isPending}>
            {summary.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            {summary.isPending ? t("ai.writing") : t("ai.summarize", { provider: providerName })}
          </Button>
        </div>
      )}
      {summary.isError ? <p className="mt-2 text-[12.5px] text-destructive">{t("ai.failed")}</p> : null}
    </div>
  );
}
