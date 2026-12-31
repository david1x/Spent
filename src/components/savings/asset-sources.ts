"use client";

import { useLocale, useTranslations } from "next-intl";
import type { BreakdownLine, BreakdownSpec } from "@/components/breakdown/breakdown";
import { useSources } from "@/components/breakdown/sources";
import type { Locale } from "@/i18n/routing";
import type { Asset, AssetPurpose, AssetsPayload } from "@/lib/assets-types";
import { toISODay } from "@/lib/period";
import { translateProviderName } from "@/lib/i18n-data";
import { dayText, PURPOSE_COLOR } from "./asset-format";

/** What the numbers of a savings or investment account are made of. */
export function useAssetSources() {
  const tw = useTranslations("savings.worth");
  const td = useTranslations("savings.details");
  const tBanks = useTranslations("banks");
  const locale = useLocale() as Locale;
  const { t, totalLine } = useSources();
  const nameOf = (a: Asset) => a.name || translateProviderName(a.provider, a.provider, tBanks);
  const key = (a: Asset) => `${a.credentialId}|${a.accountNumber}`;

  const putIn = (a: Asset): BreakdownSpec => {
    const amount = a.putIn ?? 0;
    const opening = a.openingPutIn ?? a.openingBalance;
    // Before the opening day it's already in the opening figure.
    const counted = a.flows.filter((f) => a.openingDate === null || toISODay(new Date(f.date)) >= a.openingDate);
    const complete = a.flowCount === a.flows.length;
    return {
      title: `${nameOf(a)} · ${t("putIn")}`,
      amount,
      help: "assetPutIn",
      sum: true,
      lines: [
        { key: "opening", label: t("openingValue", { date: dayText(a.openingDate ?? a.valueDay, locale) }), amount: opening },
        ...(complete
          ? counted.map(
              (f): BreakdownLine => ({
                key: String(f.id),
                label: f.description,
                note: [
                  dayText(toISODay(new Date(f.date)), locale),
                  f.accountProvider
                    ? td(f.amount > 0 ? "fromAccount" : "toAccount", {
                        account: f.accountLabel || translateProviderName(f.accountProvider, f.accountProvider, tBanks),
                      })
                    : td("outside"),
                ].join(" · "),
                amount: f.amount,
              })
            )
          : [{ key: "flows", label: t("depositsSum"), amount: amount - opening }]),
        totalLine(amount),
      ],
    };
  };
  const gain = (a: Asset): BreakdownSpec => ({
    title: `${nameOf(a)} · ${t("gain")}`,
    amount: a.gain ?? 0,
    note: t("gainNote"),
    sum: true,
    lines: [
      { key: "value", label: t("valueNow"), amount: a.value },
      { key: "putIn", label: t("lessPutIn"), amount: -(a.putIn ?? 0), open: () => putIn(a) },
      totalLine(a.gain ?? 0, t("gain")),
    ],
  });
  const value = (a: Asset): BreakdownSpec =>
    a.putIn === null
      ? {
          title: nameOf(a),
          amount: a.value,
          note: t("reportedOn", { date: dayText(a.valueDay, locale) }),
          lines: a.values.map((v) => ({ key: v.day, label: t("valueUpdate", { date: dayText(v.day, locale) }), amount: v.value })),
        }
      : {
          title: nameOf(a),
          amount: a.value,
          help: "assetValue",
          sum: true,
          lines: [
            { key: "putIn", label: t("putIn"), amount: a.putIn, open: () => putIn(a) },
            ...(Math.abs(a.gain ?? 0) >= 0.5 ? [{ key: "gain", label: t("gain"), amount: a.gain ?? 0, open: () => gain(a) }] : []),
            totalLine(a.value, t("valueNow")),
          ],
        };

  return {
    value,
    putIn,
    gain,
    monthly: (a: Asset): BreakdownSpec => {
      return {
        title: `${nameOf(a)} · ${t("deposits")}`,
        amount: a.monthly,
        note: t("averageNote"),
        lines: a.monthlyPeriods.map((m) => ({ key: m.from, label: `${dayText(m.from, locale)} – ${dayText(m.to, locale)}`, amount: m.amount })),
      };
    },
    /** Every account of one kind. */
    purpose: (data: AssetsPayload, purpose: AssetPurpose): BreakdownSpec => {
      const amount = purpose === "savings" ? data.totals.savings : data.totals.investments;
      return {
        title: tw(purpose === "savings" ? "savings" : "investments"),
        amount,
        help: purpose === "savings" ? "savingsAccounts" : "investmentAccounts",
        lines: [
          ...data.assets
            .filter((a) => a.purpose === purpose)
            .map((a) => ({ key: key(a), label: nameOf(a), swatch: PURPOSE_COLOR[a.purpose], amount: a.value, open: () => value(a) })),
          totalLine(amount),
        ],
      };
    },
    gains: (data: AssetsPayload): BreakdownSpec => ({
      title: t("gainAll"),
      amount: data.totals.gain ?? 0,
      note: t("gainNote"),
      sum: true,
      lines: [
        ...data.assets
          .filter((a) => a.gain !== null)
          .map((a) => ({ key: key(a), label: nameOf(a), swatch: PURPOSE_COLOR[a.purpose], amount: a.gain ?? 0, open: () => gain(a) })),
        totalLine(data.totals.gain ?? 0),
      ],
    }),
  };
}
