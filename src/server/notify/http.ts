import "server-only";

import { NextResponse } from "next/server";
import { getGlobalSetting, setGlobalSetting } from "../db/queries/settings";
import { isLocale } from "@/i18n/routing";
import type { NotifyErrorCode } from "@/lib/notify-types";

export const notifyError = (code: NotifyErrorCode, status = 400) => NextResponse.json({ code }, { status });

/** Someone who never touched the language setting still reads the app in some language: write to them in it. */
export function rememberLanguage(locale: unknown): void {
  if (getGlobalSetting("language") === null && isLocale(locale)) setGlobalSetting("notify_language", locale);
}
