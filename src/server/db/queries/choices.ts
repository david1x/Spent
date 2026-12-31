import "server-only";

import type { Access } from "@/server/auth";
import { isScopeKey, isSharedChoice, MAX_CHOICE_LENGTH, WORKSPACE_KEY, type Choices } from "@/lib/choice-keys";
import { getDb } from "../index";
import { listAllWorkspaceIds } from "@/server/lib/workspace-context";

const idOf = (access: Access): number => (access.role === "viewer" ? access.viewerId : 0);

/** The choices of whoever is signed in. The workspace is always one they can open. */
export function getChoices(access: Access): Choices {
  const rows = getDb()
    .prepare("SELECT key, value FROM view_choices WHERE viewer_id = ?")
    .all(idOf(access)) as { key: string; value: string }[];
  const out: Choices = {};
  for (const row of rows) if (isSharedChoice(row.key)) out[row.key] = row.value;

  const all = listAllWorkspaceIds();
  const open = access.role === "viewer" ? all.filter((id) => access.workspaceIds.includes(id)) : all;
  if (!open.includes(Number(out[WORKSPACE_KEY]))) {
    delete out[WORKSPACE_KEY];
    if (open.length > 0) out[WORKSPACE_KEY] = String(open[0]);
  }
  return out;
}

/** What's worth keeping from a request body: known keys with a string, or null to forget one. */
export function parseChoices(body: Record<string, unknown>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!isSharedChoice(key)) continue;
    if (value === null) out[key] = null;
    else if (typeof value === "string" && value.length <= MAX_CHOICE_LENGTH) {
      // Ids only: they end up in every query of every device.
      if (isScopeKey(key) && !/^\[(\d+(,\d+)*)?\]$/.test(value)) continue;
      if (key === WORKSPACE_KEY && !/^[1-9]\d*$/.test(value)) continue;
      out[key] = value;
    }
  }
  return out;
}

/**
 * Saves choices. With `onlyNew`, one already saved stays as it is: a browser
 * handing over what it used to keep to itself must not undo another's.
 */
export function saveChoices(access: Access, changes: Record<string, string | null>, onlyNew = false): void {
  const db = getDb();
  const viewer = idOf(access);
  const put = db.prepare(
    `INSERT INTO view_choices (viewer_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT(viewer_id, key) DO ${
       onlyNew ? "NOTHING" : "UPDATE SET value = excluded.value, updated_at = datetime('now') WHERE value <> excluded.value"
     }`
  );
  const drop = db.prepare("DELETE FROM view_choices WHERE viewer_id = ? AND key = ?");
  db.transaction(() => {
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) {
        if (!onlyNew) drop.run(viewer, key);
      } else put.run(viewer, key, value);
    }
  })();
}
