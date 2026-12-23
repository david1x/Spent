"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { NextIntlClientProvider, useLocale, useMessages } from "next-intl";
import type { Locale } from "@/i18n/routing";
import { useAccess } from "@/components/access-provider";
import { getCategories, translateCategories } from "@/lib/api";
import { dictionaryLabel, isForeignName } from "@/lib/category-dictionary";
import { categoryKey } from "@/lib/i18n-data";

/** Asked about already on this visit, so a name the AI can't translate isn't sent again and again. */
const asked = new Set<string>();

/**
 * Category names in the language on screen. The built-in ones come with the
 * app's messages; this adds the user's own wording, a dictionary of common
 * names, and what the AI translated, so every `categoriesSeeded` lookup in
 * the app finds them.
 */
export function CategoryLabels({ children }: { children: ReactNode }) {
  const locale = useLocale() as Locale;
  const messages = useMessages();
  const { readOnly } = useAccess();
  const queryClient = useQueryClient();
  const { data: categories } = useQuery({ queryKey: ["categories"], queryFn: () => getCategories() });

  const { merged, unknown } = useMemo(() => {
    const seeded = messages.categoriesSeeded as Record<string, string>;
    const labels: Record<string, string> = {};
    const unknown: number[] = [];
    for (const c of categories ?? []) {
      const key = categoryKey(c.name);
      const label = c.labels?.[locale] ?? seeded[key] ?? dictionaryLabel(c.name, locale);
      if (label) labels[key] = label;
      else if (isForeignName(c.name, locale)) unknown.push(c.id);
    }
    return { merged: { ...messages, categoriesSeeded: { ...seeded, ...labels } }, unknown };
  }, [messages, categories, locale]);

  const { mutate } = useMutation({
    mutationFn: (ids: number[]) => translateCategories(locale, ids),
    onSuccess: (r) => {
      if (r.translated > 0) void queryClient.invalidateQueries({ queryKey: ["categories"] });
    },
  });
  useEffect(() => {
    if (readOnly) return;
    const fresh = unknown.filter((id) => !asked.has(`${locale}:${id}`));
    if (fresh.length === 0) return;
    for (const id of fresh) asked.add(`${locale}:${id}`);
    mutate(fresh);
  }, [unknown, locale, readOnly, mutate]);

  return (
    <NextIntlClientProvider locale={locale} messages={merged}>
      {children}
    </NextIntlClientProvider>
  );
}
