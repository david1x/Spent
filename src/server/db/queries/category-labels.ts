import "server-only";

import { getDb } from "../index";
import type { Locale } from "@/i18n/routing";

export const MAX_LABEL_LENGTH = 60;

const inWorkspace = (workspaceId: number, categoryId: number) =>
  getDb().prepare("SELECT 1 FROM categories WHERE workspace_id = ? AND id = ?").get(workspaceId, categoryId) != null;

/** The user's own name for a category in one language; null goes back to the automatic one. */
export function setCategoryLabel(workspaceId: number, categoryId: number, locale: Locale, label: string | null): boolean {
  if (!inWorkspace(workspaceId, categoryId)) return false;
  const db = getDb();
  if (label === null) {
    db.prepare("DELETE FROM category_labels WHERE category_id = ? AND locale = ?").run(categoryId, locale);
  } else {
    db.prepare(
      `INSERT INTO category_labels (category_id, locale, label, by_user) VALUES (?, ?, ?, 1)
       ON CONFLICT(category_id, locale) DO UPDATE SET label = excluded.label, by_user = 1`
    ).run(categoryId, locale, label);
  }
  return true;
}

/** Keeps automatic translations, without touching any name that already has one. */
export function saveAutoLabels(locale: Locale, labels: Map<number, string>): number {
  const db = getDb();
  const insert = db.prepare(
    "INSERT OR IGNORE INTO category_labels (category_id, locale, label, by_user) VALUES (?, ?, ?, 0)"
  );
  return db.transaction(() => {
    let saved = 0;
    for (const [id, label] of labels) saved += insert.run(id, locale, label).changes;
    return saved;
  })();
}

/** Of these categories, the ones with no name in that language yet. */
export function categoriesWithoutLabel(workspaceId: number, locale: Locale, ids: number[]): { id: number; name: string }[] {
  return getDb()
    .prepare(
      `SELECT c.id, c.name FROM categories c
       WHERE c.workspace_id = ? AND c.id IN (SELECT value FROM json_each(?))
         AND NOT EXISTS (SELECT 1 FROM category_labels l WHERE l.category_id = c.id AND l.locale = ?)`
    )
    .all(workspaceId, JSON.stringify(ids), locale) as { id: number; name: string }[];
}
