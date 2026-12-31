import "server-only";

import { createTranslator } from "next-intl";
import { getGlobalSetting } from "../db/queries/settings";
import { defaultLocale, isLocale, type Locale } from "@/i18n/routing";
import en from "@/i18n/messages/en.json";
import he from "@/i18n/messages/he.json";
import { BANK_PROVIDERS } from "@/lib/types";

/** Notices go out with no page open, so the language comes from the settings and not from a cookie. */
export function notifyLocale(): Locale {
  const saved = getGlobalSetting("language") ?? getGlobalSetting("notify_language");
  return isLocale(saved) ? saved : defaultLocale;
}

export function noticeText() {
  const locale = notifyLocale();
  const messages: typeof en = locale === "he" ? (he as typeof en) : en;
  const tag = locale === "he" ? "he-IL" : "en-IL";
  return {
    t: createTranslator({ locale, messages, namespace: "notices" }),
    tSync: createTranslator({ locale, messages, namespace: "syncErrors" }),
    /** A login keeps the name it was added under, in English unless the user changed it. */
    bank: (provider: string, label: string | null) => {
      const inEnglish = BANK_PROVIDERS.find((b) => b.id === provider)?.name ?? provider;
      const translated = (messages.banks as Record<string, { name?: string }>)[provider]?.name ?? inEnglish;
      const saved = label?.trim() || inEnglish;
      return (saved.startsWith(inEnglish) ? translated + saved.slice(inEnglish.length) : saved).replace(/\s+/g, " ").slice(0, 80);
    },
    money: (n: number) => `₪${Math.round(n).toLocaleString(tag)}`,
    /** From YYYY-MM-DD. */
    day: (iso: string) => {
      const [y, m, d] = iso.split("-").map(Number);
      return new Intl.DateTimeFormat(tag, { day: "numeric", month: "long" }).format(new Date(y, m - 1, d));
    },
  };
}
