import { NextResponse } from "next/server";
import { isLocale } from "@/i18n/routing";
import { translateCategories } from "@/server/ai/translate-categories";
import { readBody } from "@/server/lib/manual-response";
import { getWorkspaceIdFromRequest } from "@/server/lib/workspace-context";

/** Asks the connected AI for names the app has no translation for. */
export async function POST(request: Request) {
  const workspaceId = getWorkspaceIdFromRequest(request);
  const { locale, ids } = await readBody<{ locale: string; ids: number[] }>(request);
  if (!locale || !isLocale(locale) || !Array.isArray(ids)) {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  try {
    const translated = await translateCategories(workspaceId, locale, ids.filter((n) => Number.isInteger(n)));
    return NextResponse.json({ translated });
  } catch {
    // The original names are still there to read; the next visit tries again.
    return NextResponse.json({ translated: 0 });
  }
}
