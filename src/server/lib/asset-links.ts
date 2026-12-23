import "server-only";

import { getDb } from "../db";
import { buildMerchantKeys } from "../insights/merchant";
import { onAssetSql } from "./asset-value";
import { linkToAccount, unlinkFromWallet, type BankRow, type LinkTarget } from "./withdrawals";
import type { AssetSuggestion, AssetType } from "@/lib/assets-types";

/**
 * Payments into savings and investments. The bank reports them like any
 * other payment, so each one is linked to the account it went to: the bank's
 * row becomes a transfer and the account gets a matching deposit.
 */

type Direction = "out" | "in";

const directionOf = (amount: number): Direction => (amount < 0 ? "out" : "in");

/** A transfer typed in by hand and the bank's own row can be this far apart. */
const MATCH_DAYS = 4;

interface CandidateRow extends BankRow {
  kind: string;
  category: string | null;
}

/** Bank and card rows that aren't half of any transfer yet. */
function unlinkedRows(workspaceId: number): CandidateRow[] {
  return getDb()
    .prepare(
      `SELECT t.id, t.credential_id, t.date, t.processed_date, t.charged_amount, t.description, t.kind, c.name AS category
       FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.workspace_id = ? AND t.is_manual = 0 AND t.status = 'completed' AND t.charged_amount != 0
         AND t.is_excluded = 0 AND t.wallet_declined = 0 AND t.card_bill_credential_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM transactions d WHERE d.transfer_of = t.id)
         AND NOT ${onAssetSql("t")}
       ORDER BY t.date`
    )
    .all(workspaceId) as CandidateRow[];
}

/** Merchant keys that also cover the keys saved in rules, which longer names may have absorbed since. */
function keysFor(workspaceId: number, rows: { description: string }[], saved: string[]): (text: string) => string {
  const keys = buildMerchantKeys(workspaceId, [...rows.map((r) => r.description), ...saved]);
  return (text) => keys.get(text) ?? text;
}

interface RuleRow {
  merchant_key: string;
  direction: Direction;
  credential_id: number | null;
  account_number: string | null;
  provider: string | null;
}

function loadRules(workspaceId: number): RuleRow[] {
  return getDb()
    .prepare(
      `SELECT r.merchant_key, r.direction, r.credential_id, r.account_number, c.provider
       FROM asset_rules r LEFT JOIN bank_credentials c ON c.id = r.credential_id
       WHERE r.workspace_id = ?`
    )
    .all(workspaceId) as RuleRow[];
}

/** Links what the rules cover, and what the user already typed in by hand. Safe to run any time. */
export function reconcileAssets(workspaceId: number): number {
  const db = getDb();
  const rules = loadRules(workspaceId).filter((r) => r.credential_id != null);
  const typed = db
    .prepare(
      `SELECT s.id, s.credential_id AS credentialId, s.charged_amount AS amount, s.date, a.id AS assetId
       FROM transactions s
       JOIN transactions a ON (a.transfer_of = s.id OR a.id = s.transfer_of)
       WHERE s.workspace_id = ? AND s.is_manual = 1 AND a.is_manual = 1 AND s.kind = 'transfer'
         AND NOT ${onAssetSql("s")} AND ${onAssetSql("a")}`
    )
    .all(workspaceId) as { id: number; credentialId: number; amount: number; date: string; assetId: number }[];
  if (rules.length === 0 && typed.length === 0) return 0;

  const rows = unlinkedRows(workspaceId);
  const keyOf = keysFor(workspaceId, rows, rules.map((r) => r.merchant_key));
  const byKey = new Map(rules.map((r) => [`${keyOf(r.merchant_key)}|${r.direction}`, r]));
  const taken = new Set<number>();

  let linked = 0;
  db.transaction(() => {
    for (const row of rows) {
      const gap = (date: string) => Math.abs(Date.parse(date) - Date.parse(row.date)) / 86_400_000;
      const mine = typed
        .filter(
          (t) =>
            !taken.has(t.id) &&
            t.credentialId === row.credential_id &&
            Math.abs(t.amount - row.charged_amount) < 0.01 &&
            gap(t.date) <= MATCH_DAYS
        )
        .sort((a, b) => gap(a.date) - gap(b.date))[0];
      if (mine) {
        // The user noted this one already: their half on the savings account
        // now belongs to the bank's row, and the stand-in for that row goes.
        taken.add(mine.id);
        db.prepare("UPDATE transactions SET transfer_of = NULL WHERE id = ?").run(mine.id);
        db.prepare("UPDATE transactions SET transfer_of = ? WHERE id = ?").run(row.id, mine.assetId);
        db.prepare("DELETE FROM transactions WHERE id = ?").run(mine.id);
        db.prepare("UPDATE transactions SET kind = 'transfer', needs_review = 0, updated_at = datetime('now') WHERE id = ?").run(row.id);
        linked++;
        continue;
      }
      const rule = byKey.get(`${keyOf(row.description)}|${directionOf(row.charged_amount)}`);
      if (!rule || rule.credential_id == null || !rule.provider) continue;
      linkToAccount(workspaceId, row, {
        credentialId: rule.credential_id,
        accountNumber: rule.account_number ?? "",
        provider: rule.provider,
      });
      linked++;
    }
  })();
  return linked;
}

function saveRule(workspaceId: number, key: string, direction: Direction, target: LinkTarget | null): void {
  getDb()
    .prepare(
      `INSERT INTO asset_rules (workspace_id, merchant_key, direction, credential_id, account_number) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, merchant_key, direction) DO UPDATE SET
         credential_id = excluded.credential_id, account_number = excluded.account_number`
    )
    .run(workspaceId, key, direction, target?.credentialId ?? null, target?.accountNumber ?? null);
}

function keyOfRow(workspaceId: number, row: { description: string }): string {
  const all = getDb()
    .prepare("SELECT DISTINCT description FROM transactions WHERE workspace_id = ? AND is_manual = 0")
    .all(workspaceId) as { description: string }[];
  return keysFor(workspaceId, all, [])(row.description);
}

/** Links one row, and with `always` every one like it, past and future. Returns how many were linked. */
export function linkPayment(workspaceId: number, row: BankRow, target: LinkTarget, always: boolean): number {
  const db = getDb();
  return db.transaction(() => {
    unlinkFromWallet(row.id, false);
    linkToAccount(workspaceId, row, target);
    if (!always) return 1;
    saveRule(workspaceId, keyOfRow(workspaceId, row), directionOf(row.charged_amount), target);
    return 1 + reconcileAssets(workspaceId);
  })();
}

/** "This isn't savings": payments like it aren't suggested again. */
export function dismissSuggestion(workspaceId: number, row: BankRow): void {
  saveRule(workspaceId, keyOfRow(workspaceId, row), directionOf(row.charged_amount), null);
}

// ---------------------------------------------------------------------------
// What looks like savings

/** Hebrew has no \b, so words are told apart by what's around them. */
const word = (s: string) => new RegExp(`(^|[^\\p{L}])(?:${s})(?=$|[^\\p{L}])`, "iu");

const LOOKS_LIKE: readonly { type: AssetType; patterns: readonly RegExp[] }[] = [
  { type: "hishtalmut", patterns: [/השתלמות/] },
  { type: "pension", patterns: [/פנסי(?:ה|וני)/, /\bpension\b/i] },
  { type: "gemel", patterns: [word('גמל|קופ"ג|קופת גמל')] },
  { type: "deposit", patterns: [/פי?קדון/, word('פק"מ|פק״מ|פק\'\'מ'), /\btime deposit\b/i] },
  { type: "savings", patterns: [/חי?סכון|חסכונות/, /\bsavings?\b/i] },
  { type: "crypto", patterns: [/ביטקוין|קריפטו|ביטס אוף גולד/, /\b(?:bit2c|bits of gold|coinbase|binance|kraken|crypto)\b/i] },
  {
    type: "brokerage",
    patterns: [
      /ניירות ערך|אלטשולר|ילין לפידות|אנליסט|אקסלנס|פסגות|איטורו|השקעות/,
      word('מיטב|מיטב דש|אי\\.?בי\\.?אי|ני"ע|בלינק|אינטראקטיב'),
      /\b(?:ibi|ibkr|interactive brokers|etoro|colmex|plus500|meitav|altshuler|psagot|blink)\b/i,
    ],
  },
];

/** What the bank charges around savings, not the savings themselves. */
const NOT_SAVINGS = /עמל[הת]|דמי|ריבית|מס |fee\b|interest\b/i;

/** What users call their own categories for this. */
const SAVING_CATEGORY = /^(savings?|investments?|חי?סכון|חסכונות|השקעות)$/i;

export function guessType(description: string, category: string | null = null): AssetType | null {
  if (NOT_SAVINGS.test(description)) return null;
  const hit = LOOKS_LIKE.find((l) => l.patterns.some((p) => p.test(description)));
  if (hit) return hit.type;
  if (category && SAVING_CATEGORY.test(category.trim())) return /invest|השקע/i.test(category) ? "brokerage" : "savings";
  return null;
}

/** How far back a payment still says something about now. */
const SUGGEST_DAYS = 400;
const MAX_SUGGESTIONS = 4;

export function listAssetSuggestions(workspaceId: number): AssetSuggestion[] {
  const since = Date.now() - SUGGEST_DAYS * 86_400_000;
  const rows = unlinkedRows(workspaceId).filter((r) => r.charged_amount < 0 && Date.parse(r.date) >= since);
  if (rows.length === 0) return [];
  const rules = loadRules(workspaceId);
  const keyOf = keysFor(workspaceId, rows, rules.map((r) => r.merchant_key));
  const known = new Set(rules.filter((r) => r.direction === "out").map((r) => keyOf(r.merchant_key)));

  const groups = new Map<string, { rows: CandidateRow[]; type: AssetType }>();
  for (const row of rows) {
    const type = guessType(row.description, row.category);
    const key = keyOf(row.description);
    if (!type || known.has(key)) continue;
    const g = groups.get(key) ?? { rows: [], type };
    g.rows.push(row);
    groups.set(key, g);
  }
  return [...groups.entries()]
    .map(([key, { rows: list, type }]) => {
      const last = list[list.length - 1];
      const amounts = list.map((r) => -r.charged_amount).sort((a, b) => a - b);
      return {
        key,
        type,
        description: last.description,
        transactionId: last.id,
        count: list.length,
        total: Math.round(amounts.reduce((s, a) => s + a, 0)),
        typical: amounts[amounts.length >> 1],
        lastDate: last.date,
      };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, MAX_SUGGESTIONS);
}
