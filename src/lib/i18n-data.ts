"use client";

import { useTranslations } from "next-intl";
import type { FormatLastSyncLabels } from "./formatters";

type TranslatorFn = ReturnType<typeof useTranslations<string>>;

/** A dot in a message key means nesting, so names with one are looked up without it. */
export function categoryKey(rawName: string): string {
  return rawName.replaceAll(".", "\u2024");
}

export function translateCategoryName(
  rawName: string,
  tCat: TranslatorFn,
): string {
  const key = categoryKey(rawName);
  if (!key || !tCat.has(key)) return rawName;
  // Raw: a name the user wrote may hold characters the message syntax reads as its own.
  const label: unknown = tCat.raw(key);
  return typeof label === "string" && label ? label : rawName;
}

export function translateProviderName(
  providerId: string,
  fallback: string,
  tBanks: TranslatorFn,
): string {
  try {
    const key = `${providerId}.name`;
    const translated = tBanks(key);
    return translated && translated !== key ? translated : fallback;
  } catch {
    return fallback;
  }
}

export function translateProviderBlurb(
  providerId: string,
  fallback: string,
  tBanks: TranslatorFn,
): string {
  try {
    const key = `${providerId}.blurb`;
    const translated = tBanks(key);
    return translated && translated !== key ? translated : fallback;
  } catch {
    return fallback;
  }
}

export function useFormatterLabels(): FormatLastSyncLabels {
  const t = useTranslations("formatters");
  return {
    never: t("neverSynced"),
    justNow: t("justNow"),
    minute: (n) => t("minutesAgoShort", { count: n }),
    hour: (n) => t("hoursAgoShort", { count: n }),
    day: (n) => t("daysAgoShort", { count: n }),
    week: (n) => t("weeksAgoShort", { count: n }),
    monthAgo: (n) => t("monthsAgoShort", { count: n }),
  };
}
