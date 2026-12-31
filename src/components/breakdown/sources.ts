"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { bcpFor, formatWhole, parseLocalDate } from "@/components/home/home-format";
import type { HelpTopic } from "@/components/ui/help-tip";
import type { Locale } from "@/i18n/routing";
import { accountTailText } from "@/lib/account-tail";
import type { CyclePart } from "@/lib/breakdown-types";
import type { CashAccount, CashCycle, CashEvent, CashLeft, CashStatus } from "@/lib/cash-types";
import { formatCurrency } from "@/lib/formatters";
import { translateProviderName } from "@/lib/i18n-data";
import type { BreakdownLine, BreakdownSpec } from "./breakdown";

type Range = { from: string; to: string };
type Extra = Partial<Omit<BreakdownSpec, "amount" | "rows">>;

/** Lines worth less than a shekel are rounding. */
const real = (line: BreakdownLine) => line.total || line.text !== undefined || Math.abs(line.amount) >= 0.5;

/** What a number that several screens show is made of: spending, income, accounts, what's left. */
export function useSources() {
  const t = useTranslations("breakdown");
  const tLeft = useTranslations("home.left");
  const tBill = useTranslations("home.bill");
  const tCash = useTranslations("home.cash");
  const tBanks = useTranslations("banks");
  const format = useFormatter();
  const locale = useLocale() as Locale;

  const day = (iso: string) => {
    const d = parseLocalDate(iso);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString(bcpFor(locale), { day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) });
  };
  const whole = (n: number) => `${n < 0 ? "−" : ""}${formatWhole(n, locale)}`;
  const totalLine = (amount: number, label = t("total")): BreakdownLine => ({ key: "total", label, amount, total: true });

  // ------------------------------------------------------------------ totals

  const listLink = (range: Range, segment: "spending" | "counted_income" | "not_counted") => ({
    href: `/transactions?segment=${segment}&from=${range.from}&to=${range.to}`,
    label: t("inList"),
  });
  const spending = (range: Range, amount: number, extra: Extra = {}): BreakdownSpec => ({
    title: t("spending"),
    amount,
    help: "spent",
    link: listLink(range, "spending"),
    ...extra,
    rows: { of: "spending", ...pick(range) },
  });
  const income = (range: Range, amount: number, extra: Extra = {}): BreakdownSpec => ({
    title: t("income"),
    amount,
    help: "income",
    link: listLink(range, "counted_income"),
    ...extra,
    rows: { of: "income", ...pick(range) },
  });
  const inCategory = (range: Range, amount: number, title: string, category: number | number[] | "none", whole?: true): BreakdownSpec => ({
    title,
    amount,
    note: t("categoryNote"),
    rows: { of: "spending", ...pick(range), category, whole },
  });
  const saved = (range: Range, amount: number, title: string): BreakdownSpec => ({
    title,
    amount,
    help: "saved",
    rows: { of: "saved", ...pick(range) },
    link: { href: "/savings", label: t("toSavings") },
  });
  /** An average or a median, and the months it's from. */
  const months = (
    title: string,
    amount: number,
    list: { from: string; to: string; amount: number; label: string }[],
    extra: Extra & { of?: "spending" | "income"; category?: number | "none" } = {}
  ): BreakdownSpec => {
    const { of = "spending", category, ...rest } = extra;
    return {
      title,
      amount,
      lines: list.map((m) => ({
        key: m.from,
        label: m.label,
        amount: m.amount,
        open:
          category !== undefined
            ? () => inCategory(m, m.amount, `${title} · ${m.label}`, category)
            : () => (of === "income" ? income : spending)(m, m.amount, { title: `${t(of)} · ${m.label}` }),
      })),
      ...rest,
    };
  };
  /** Where spending ends up if the days left go like the days so far. */
  const pace = (range: Range, spent: number, projected: number, days?: { done: number; all: number }): BreakdownSpec => ({
    title: t("paceTitle"),
    amount: projected,
    note: t("paceNote"),
    sum: true,
    lines: [
      { key: "spent", label: t("soFar"), amount: spent, open: () => spending(range, spent) },
      {
        key: "rest",
        label: t("paceRest"),
        amount: projected - spent,
        note: days ? t("paceDays", { days: Math.max(0, days.all - days.done), amount: whole(spent / Math.max(1, days.done)) }) : undefined,
      },
      totalLine(projected),
    ],
  });
  const target = (range: Range, amount: number, spent: number, ofSpent = () => spending(range, spent)): BreakdownSpec => ({
    title: t("target"),
    amount,
    help: "monthlyTarget",
    lines: [
      { key: "target", label: t("target"), amount },
      { key: "spent", label: t("soFar"), amount: spent, open: ofSpent },
      { key: "remaining", label: t(amount >= spent ? "targetLeft" : "targetOver"), amount: Math.abs(amount - spent), total: true },
    ],
    link: { href: "/settings/general#section-monthly-target", label: t("changeTarget") },
  });
  /** How far spending is from the target. */
  const targetGap = (range: Range, amount: number, spent: number): BreakdownSpec => ({
    ...target(range, amount, spent),
    title: t(amount >= spent ? "targetLeft" : "targetOver"),
    amount: Math.abs(amount - spent),
    help: undefined,
  });
  /** How far spending is from today's part of the target. */
  const schedule = (range: Range, amount: number, spent: number, expected: number, passed: string): BreakdownSpec => ({
    title: t("scheduleGap"),
    amount: Math.abs(spent - expected),
    note: t("expectedNote"),
    lines: [
      { key: "target", label: t("target"), amount, open: () => target(range, amount, spent) },
      { key: "days", label: t("daysPassed"), amount: 0, text: passed },
      { key: "expected", label: t("expectedByNow"), amount: expected },
      { key: "spent", label: t("soFar"), amount: spent, open: () => spending(range, spent) },
      totalLine(Math.abs(spent - expected), t("difference")),
    ],
  });
  const merchant = (name: string, amount: number, direction: "out" | "in", extra: Extra = {}): BreakdownSpec => ({
    title: name,
    amount,
    rowsTitle: t(direction === "out" ? "pastPayments" : "pastIncome"),
    ...extra,
    rows: { of: "merchant", merchant: name, direction },
  });

  // -------------------------------------------------------------------- cash

  const cash = (data: CashStatus) => {
    const accountName = (a: Pick<CashAccount, "provider" | "label">) => a.label?.trim() || translateProviderName(a.provider, a.provider, tBanks);
    const now = { from: data.periodStart, to: data.today };
    const sqlite = (value: string) => new Date(`${value.replace(" ", "T")}Z`);
    const updated = (a: CashAccount) => {
      const at = sqlite(a.updatedAt);
      const clock = new Date();
      return a.manual ? tCash("manualTag") : tCash(a.byUser ? "byUser" : "updatedWhen", { when: format.relativeTime(at > clock ? clock : at, clock) });
    };

    const account = (a: CashAccount): BreakdownSpec => {
      const name = `${accountName(a)}${a.manual ? "" : ` \u2066${accountTailText(a.accountNumber)}\u2069`}`;
      if (a.currency !== "ILS") {
        return {
          title: name,
          amount: a.balance,
          text: formatCurrency(a.balance, a.currency, locale),
          note: updated(a),
          lines: [{ key: "ils", label: t("inShekels"), amount: a.balanceIls }],
        };
      }
      return {
        title: name,
        amount: a.balance,
        note: `${updated(a)}. ${t("accountNote", { date: day(data.periodStart) })}`,
        signed: true,
        rows: { of: "account", credentialId: a.credentialId, accountNumber: a.accountNumber, from: data.periodStart },
        rest: { label: t("before", { date: day(data.periodStart) }), total: a.balance },
      };
    };

    const available = (): BreakdownSpec => ({
      title: t("inAccounts"),
      amount: data.available,
      help: "accounts",
      sum: true,
      lines: [
        ...data.accounts
          .filter((a) => !a.savings)
          .map(
            (a): BreakdownLine => ({
              key: `${a.credentialId}|${a.accountNumber}`,
              label: accountName(a),
              note: [a.manual ? null : `\u2066${accountTailText(a.accountNumber)}\u2069`, updated(a)].filter(Boolean).join(" · "),
              amount: a.balanceIls,
              open: () => account(a),
            })
          ),
        totalLine(data.available),
      ],
    });

    const event = (e: CashEvent): BreakdownSpec => {
      const note = [
        t(e.late ? "expectedLate" : e.card ? "chargedOn" : "expectedOn", { date: day(e.date) }),
        e.card?.open ? t("stillOpen") : e.estimated ? t("estimate") : null,
      ]
        .filter(Boolean)
        .join(" ");
      if (e.card) {
        const { credentialId, accountNumber, immediate } = e.card;
        return {
          title: t("cardBill", { card: `${e.label} \u2066${accountTailText(accountNumber)}\u2069` }),
          amount: -e.amount,
          note,
          rows: { of: "statement", credentialId, accountNumber, date: e.date, immediate },
        };
      }
      return merchant(e.label, Math.abs(e.amount), e.amount < 0 ? "out" : "in", { note });
    };
    /** `sign` -1 reads money going out as a positive number. */
    const eventLines = (events: CashEvent[], sign: 1 | -1 = 1): BreakdownLine[] =>
      events.map((e, i) => ({
        key: `${e.date}|${e.label}|${e.card?.accountNumber ?? ""}|${i}`,
        label: e.label,
        note: [
          e.card ? `\u2066${accountTailText(e.card.accountNumber)}\u2069` : null,
          day(e.date),
          e.late ? tCash("late") : null,
          e.card ? tCash(e.card.open ? "cardSoFar" : "cardCount", { count: e.card.count }) : e.estimated ? t("about") : null,
        ]
          .filter(Boolean)
          .join(" · "),
        amount: sign * e.amount,
        open: () => event(e),
      }));

    const cardEvents = [...data.events, ...data.later].filter((e) => e.kind === "card_bill");
    const cardsDue = (amount: number): BreakdownSpec => ({
      title: t("cardsWaiting"),
      amount,
      help: "cardsWaiting",
      sum: true,
      lines: [...eventLines(cardEvents, -1), totalLine(amount)],
    });
    /** The accounts, less card purchases on their way out. */
    const afterCards = (title: string, dueAmount: number, help?: HelpTopic): BreakdownSpec => ({
      title,
      amount: data.available - dueAmount,
      help,
      sum: true,
      lines: [
        { key: "available", label: t("inAccounts"), amount: data.available, open: available },
        { key: "cards", label: t("cardsWaiting"), amount: -dueAmount, open: () => cardsDue(dueAmount) },
        totalLine(data.available - dueAmount),
      ].filter(real),
    });
    const events = (title: string, list: CashEvent[], sign: 1 | -1 = 1, help?: HelpTopic): BreakdownSpec => {
      const amount = sign * list.reduce((s, e) => s + e.amount, 0);
      return { title, amount, help, sum: true, lines: [...eventLines(list, sign), totalLine(amount)] };
    };

    const left = (l: CashLeft) => {
      const parts = {
        income: () => income(now, l.income),
        spent: () => spending(now, l.spent),
        saved: () => saved(now, l.saved, tLeft(l.saved < 0 ? "unsaved" : "saved")),
        other: (): BreakdownSpec => ({ title: tLeft("other"), amount: l.other, help: "other", signed: true, rows: { of: "leftOther" } }),
      };
      const total = (): BreakdownSpec =>
        l.carryOver
          ? afterCards(tLeft("label"), l.cardsDue, "left")
          : {
              title: tLeft("label"),
              amount: l.left,
              help: "leftThisPeriod",
              sum: true,
              lines: [
                { key: "income", label: tLeft("income"), amount: l.income, open: parts.income },
                { key: "spent", label: tLeft("spent"), amount: -l.spent, open: parts.spent },
                { key: "saved", label: tLeft("saved"), amount: -l.saved, open: parts.saved },
                totalLine(l.left),
              ].filter(real),
            };
      return {
        ...parts,
        total,
        carriedIn: (): BreakdownSpec => ({
          title: tLeft("carriedIn"),
          amount: l.carriedIn,
          help: "carriedIn",
          note: t("backwards"),
          sum: true,
          lines: [
            { key: "left", label: t("leftNow"), amount: l.left, open: total },
            { key: "income", label: t("lessIncome"), amount: -l.income, open: parts.income },
            { key: "spent", label: t("plusSpent"), amount: l.spent, open: parts.spent },
            { key: "saved", label: t(l.saved < 0 ? "lessUnsaved" : "plusSaved"), amount: l.saved, open: parts.saved },
            { key: "other", label: t("otherMoves"), amount: -l.other, open: parts.other },
            totalLine(l.carriedIn),
          ].filter(real),
        }),
        perDay: (amount: number, days: number, bills: CashEvent[]): BreakdownSpec => {
          const due = -bills.reduce((s, e) => s + e.amount, 0);
          return {
            title: t("perDayTitle"),
            amount,
            note: t("perDayNote"),
            sum: true,
            lines: [
              { key: "left", label: t("leftNow"), amount: l.left, open: total },
              { key: "bills", label: t("billsAhead"), amount: -due, open: () => events(t("billsAhead"), bills, -1) },
              { key: "days", label: t("daysLeft"), amount: 0, text: String(days) },
              totalLine(amount, t("perDay")),
            ].filter(real),
          };
        },
      };
    };

    const cycle = (c: CashCycle) => {
      // A last bill the bank hasn't shown yet belongs to the month before.
      const current = data.events.filter((e) => e.billMonth === undefined || e.billMonth >= c.from);
      const due = (kind: CashEvent["kind"]) => current.filter((e) => e.kind === kind);
      const happened = (part: CyclePart, title: string, amount: number, help: HelpTopic): BreakdownSpec => ({
        title,
        amount,
        help,
        signed: part === "other",
        rows: { of: "cycle", part },
      });
      const both = (
        title: string,
        help: HelpTopic,
        part: CyclePart,
        done: number,
        doneLabel: string,
        expected: CashEvent[],
        sign: 1 | -1
      ): BreakdownSpec => {
        if (expected.length === 0) return happened(part, title, done, help);
        const amount = done + sign * expected.reduce((s, e) => s + e.amount, 0);
        return {
          title,
          amount,
          help,
          sum: true,
          lines: [
            { key: "done", label: doneLabel, amount: done, open: () => happened(part, `${title} · ${doneLabel}`, done, help) },
            ...eventLines(expected, sign),
            totalLine(amount),
          ].filter(real),
        };
      };
      const arrived = t("arrived");
      const out = t("alreadyOut");
      const parts = {
        income: () => both(tBill("income"), "cycleIncome", "income", c.income, arrived, due("income"), 1),
        direct: () => both(tBill("direct"), "cycleDirect", "spending", c.spent, out, due("bill"), -1),
        saved: () => both(tBill("saved"), "cycleSaved", "saving", c.saved, out, due("saving"), -1),
        cards: () => both(tBill("cards"), "cycleCards", "card_bill", c.cardsPaid, out, due("card_bill"), -1),
        other: () => happened("other", tBill("other"), c.other, "cycleOther"),
      };
      const carried = (): BreakdownSpec => ({
        title: tBill("carried"),
        amount: c.carriedIn,
        help: "cycleCarried",
        note: t("backwards"),
        sum: true,
        lines: [
          { key: "available", label: t("inAccounts"), amount: data.available, open: available },
          { key: "income", label: t("lessIncome"), amount: -c.income, open: () => happened("income", tBill("income"), c.income, "cycleIncome") },
          { key: "spent", label: t("plusDirect"), amount: c.spent, open: () => happened("spending", tBill("direct"), c.spent, "cycleDirect") },
          { key: "saved", label: t(c.saved < 0 ? "lessUnsaved" : "plusSaved"), amount: c.saved, open: () => happened("saving", tBill("saved"), c.saved, "cycleSaved") },
          { key: "cards", label: t("plusCards"), amount: c.cardsPaid, open: () => happened("card_bill", tBill("cards"), c.cardsPaid, "cycleCards") },
          { key: "other", label: t("otherMoves"), amount: -c.other, open: parts.other },
          {
            key: "late",
            label: t("lateBill"),
            amount: -c.lateBill,
            open: () => events(t("lateBill"), data.events.filter((e) => !current.includes(e)), -1),
          },
          totalLine(c.carriedIn),
        ].filter(real),
      });
      const total = (): BreakdownSpec => ({
        title: tBill("leftAfter", { date: day(c.to) }),
        amount: c.left,
        help: "cycleLeft",
        sum: true,
        lines: [
          { key: "carried", label: tBill("carried"), amount: c.carriedIn, open: carried },
          { key: "income", label: tBill("income"), amount: c.income + c.incomeDue, open: parts.income },
          { key: "direct", label: tBill("direct"), amount: -(c.spent + c.spentDue), open: parts.direct },
          { key: "saved", label: tBill("saved"), amount: -(c.saved + c.savedDue), open: parts.saved },
          { key: "cards", label: tBill("cards"), amount: -(c.cardsPaid + c.cardsDue), open: parts.cards },
          { key: "other", label: tBill("other"), amount: c.other, open: parts.other },
          totalLine(c.left),
        ].filter(real),
      });
      return {
        ...parts,
        carried,
        total,
        usual: (): BreakdownSpec => ({
          title: t("usualTitle"),
          amount: c.usualLeft,
          help: "cycleUsual",
          sum: true,
          lines: [
            { key: "left", label: tBill("leftAfter", { date: day(c.to) }), amount: c.left, open: total },
            { key: "installments", label: t("moreInstallments"), note: t("moreInstallmentsNote"), amount: -c.moreInstallments },
            { key: "purchases", label: t("morePurchases"), note: t("morePurchasesNote"), amount: -(c.morePurchases ?? 0) },
            totalLine(c.usualLeft),
          ].filter(real),
        }),
      };
    };

    return {
      account,
      available,
      cardsDue,
      afterCards,
      event,
      events,
      left,
      cycle,
      projected: (): BreakdownSpec => ({
        title: t("projectedOn", { date: day(data.periodEnd) }),
        amount: data.projected,
        sum: true,
        lines: [
          { key: "available", label: t("inAccounts"), amount: data.available, open: available },
          ...eventLines(data.events),
          totalLine(data.projected),
        ],
      }),
      projectedAfterLater: (): BreakdownSpec => ({
        title: t("projectedLater"),
        amount: data.projectedAfterLater,
        sum: true,
        lines: [
          { key: "projected", label: t("projectedOn", { date: day(data.periodEnd) }), amount: data.projected },
          ...eventLines(data.later),
          totalLine(data.projectedAfterLater),
        ],
      }),
    };
  };

  return { t, day, whole, totalLine, spending, income, inCategory, saved, months, pace, target, targetGap, schedule, merchant, cash };
}

/** Only the dates: ranges are often a bigger object. */
const pick = ({ from, to }: Range): Range => ({ from, to });
