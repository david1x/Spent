import "server-only";

import type { Locale } from "@/i18n/routing";
import { categoriesWithoutLabel, MAX_LABEL_LENGTH, saveAutoLabels } from "../db/queries/category-labels";
import { createAIProvider } from "./factory";

const MAX_NAMES = 60;

/**
 * Names the user made up, translated by the connected AI and kept. Only the
 * names are sent. Without an AI they stay as written.
 */
export async function translateCategories(workspaceId: number, locale: Locale, ids: number[]): Promise<number> {
  const provider = createAIProvider();
  if (!provider) return 0;
  const wanted = categoriesWithoutLabel(workspaceId, locale, ids.slice(0, MAX_NAMES));
  if (wanted.length === 0) return 0;
  const language = locale === "he" ? "Hebrew" : "English";
  const answer = await provider.complete(
    [
      `You translate the names of spending categories in a household budget app to ${language}.`,
      "Use the short, natural word people in Israel would use for it in a budget, one to four words.",
      "Keep brand names as they are.",
      'You get a JSON array of names. Answer with only a JSON array of the translations, same length, same order.',
    ].join(" "),
    JSON.stringify(wanted.map((c) => c.name)),
    { maxTokens: 1500 }
  );
  const list = JSON.parse(answer.slice(answer.indexOf("["), answer.lastIndexOf("]") + 1)) as unknown;
  if (!Array.isArray(list) || list.length !== wanted.length) throw new Error("Unexpected answer");
  const labels = new Map<number, string>();
  wanted.forEach((c, i) => {
    const label = typeof list[i] === "string" ? (list[i] as string).trim() : "";
    if (label && label.length <= MAX_LABEL_LENGTH) labels.set(c.id, label);
  });
  return saveAutoLabels(locale, labels);
}
