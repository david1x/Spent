import "server-only";

import { getDb } from "../db";
import { MANUAL_PROVIDER } from "@/lib/types";

/**
 * Every transaction belongs to a sync run. Typed-in ones share a single run
 * per workspace, dated far in the past and tied to no login, so it never
 * reads as a recent sync of anything.
 */
export function manualSyncRunId(workspaceId: number): number {
  const db = getDb();
  const existing = db
    .prepare("SELECT id FROM sync_runs WHERE workspace_id = ? AND provider = ? LIMIT 1")
    .get(workspaceId, MANUAL_PROVIDER) as { id: number } | undefined;
  if (existing) return existing.id;
  return Number(
    db
      .prepare(
        `INSERT INTO sync_runs (workspace_id, provider, credential_id, started_at, completed_at, status, scrape_from_date)
         VALUES (?, ?, NULL, '1970-01-01 00:00:00', '1970-01-01 00:00:00', 'completed', '1970-01-01')`
      )
      .run(workspaceId, MANUAL_PROVIDER).lastInsertRowid
  );
}
