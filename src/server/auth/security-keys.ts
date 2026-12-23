import "server-only";

import type { JsonWebKey } from "crypto";
import { getDb } from "../db/index";
import type { NewKey } from "./webauthn";

/** The stored security keys. `viewerId` null is the owner, as everywhere in sign-in. */

export interface StoredKey {
  id: number;
  credentialId: string;
  publicKey: JsonWebKey;
  algorithm: number;
  signCount: number;
  transports: string[];
  rpId: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

interface KeyRow {
  id: number;
  credential_id: string;
  public_key: string;
  algorithm: number;
  sign_count: number;
  transports: string;
  rp_id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export function listKeys(viewerId: number | null): StoredKey[] {
  const rows = getDb()
    .prepare("SELECT * FROM security_keys WHERE viewer_id IS ? ORDER BY id")
    .all(viewerId) as KeyRow[];
  return rows.map((r) => ({
    id: r.id,
    credentialId: r.credential_id,
    publicKey: JSON.parse(r.public_key) as JsonWebKey,
    algorithm: r.algorithm,
    signCount: r.sign_count,
    transports: JSON.parse(r.transports) as string[],
    rpId: r.rp_id,
    name: r.name,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
  }));
}

export function countKeys(viewerId: number | null): number {
  const row = getDb().prepare("SELECT COUNT(*) AS n FROM security_keys WHERE viewer_id IS ?").get(viewerId) as { n: number };
  return row.n;
}

export function insertKey(
  viewerId: number | null,
  key: NewKey & { name: string; rpId: string; transports: string[] }
): void {
  getDb()
    .prepare(
      `INSERT INTO security_keys (viewer_id, credential_id, public_key, algorithm, sign_count, transports, rp_id, name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      viewerId,
      key.credentialId,
      JSON.stringify(key.publicKey),
      key.algorithm,
      key.signCount,
      JSON.stringify(key.transports),
      key.rpId,
      key.name
    );
}

export function credentialExists(credentialId: string): boolean {
  return getDb().prepare("SELECT 1 FROM security_keys WHERE credential_id = ?").get(credentialId) != null;
}

export function markKeyUsed(id: number, signCount: number): void {
  getDb()
    .prepare("UPDATE security_keys SET sign_count = ?, last_used_at = datetime('now') WHERE id = ?")
    .run(signCount, id);
}

export function renameKey(viewerId: number | null, id: number, name: string): boolean {
  return getDb().prepare("UPDATE security_keys SET name = ? WHERE id = ? AND viewer_id IS ?").run(name, id, viewerId).changes > 0;
}

export function deleteKey(viewerId: number | null, id: number): boolean {
  return getDb().prepare("DELETE FROM security_keys WHERE id = ? AND viewer_id IS ?").run(id, viewerId).changes > 0;
}

export function deleteAllKeys(viewerId: number | null): void {
  getDb().prepare("DELETE FROM security_keys WHERE viewer_id IS ?").run(viewerId);
}
