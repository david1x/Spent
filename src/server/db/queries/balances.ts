import "server-only";

import { getDb } from "../index";
import { normalizeCurrency } from "@/lib/currency";
import { scopeSql } from "@/server/lib/scope";
import type { ScrapedAccount } from "@/server/scrapers/types";
import { MANUAL_ACCOUNT_NUMBER, MANUAL_PROVIDER } from "@/lib/types";
import { listManualAccounts } from "./manual";

export interface AccountBalanceRow {
  credentialId: number;
  provider: string;
  label: string | null;
  accountNumber: string;
  /** In the account's own currency. */
  balance: number;
  currency: string;
  savings: boolean;
  /** When the bank last reported it. UTC, SQLite format. Now, for an account kept by hand. */
  updatedAt: string;
  /** Kept by hand (a cash wallet). */
  manual: boolean;
  /** Typed in by the user, for a bank that doesn't report one. */
  byUser: boolean;
}

/**
 * Keeps the balance each account reported on this sync. An account the
 * bank left out this time (a page that failed to load) keeps its last one;
 * its date shows how old it is.
 */
export function saveAccountBalances(credentialId: number, accounts: ScrapedAccount[]): void {
  const db = getDb();
  const upsert = db.prepare(
    `INSERT INTO account_balances (credential_id, account_number, balance, currency, savings, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(credential_id, account_number) DO UPDATE SET
       balance = excluded.balance, currency = excluded.currency,
       savings = excluded.savings, updated_at = excluded.updated_at, by_user = 0`
  );
  // Savings keep a value per day, for how they grow over time.
  const remember = db.prepare(
    `INSERT INTO asset_values (credential_id, account_number, day, value) VALUES (?, ?, date('now', 'localtime'), ?)
     ON CONFLICT(credential_id, account_number, day) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  );
  db.transaction(() => {
    for (const a of accounts) {
      if (a.balance === undefined) continue;
      upsert.run(credentialId, a.accountNumber, a.balance, normalizeCurrency(a.currency ?? "ILS"), a.savings ? 1 : 0);
      if (a.savings) remember.run(credentialId, a.accountNumber, a.balance);
    }
  })();
}

/**
 * A balance read from an imported file, as of the file's latest row. Kept
 * only when it isn't older than the one already known, so importing an old
 * file never rolls back a synced balance. True when it was kept.
 */
export function saveImportedBalance(credentialId: number, accountNumber: string, balance: number, asOf: Date): boolean {
  const at = asOf.toISOString().replace("T", " ").slice(0, 19);
  const res = getDb()
    .prepare(
      `INSERT INTO account_balances (credential_id, account_number, balance, currency, savings, updated_at)
       VALUES (?, ?, ?, 'ILS', 0, ?)
       ON CONFLICT(credential_id, account_number) DO UPDATE SET
         balance = excluded.balance, currency = excluded.currency, updated_at = excluded.updated_at, by_user = 0
       WHERE excluded.updated_at >= account_balances.updated_at`
    )
    .run(credentialId, accountNumber, balance, at);
  return res.changes > 0;
}

/** The user's own figure for what's in an account now, until the bank reports one. */
export function saveTypedBalance(credentialId: number, accountNumber: string, balance: number): void {
  getDb()
    .prepare(
      `INSERT INTO account_balances (credential_id, account_number, balance, currency, savings, updated_at, by_user)
       VALUES (?, ?, ?, 'ILS', 0, datetime('now'), 1)
       ON CONFLICT(credential_id, account_number) DO UPDATE SET
         balance = excluded.balance, updated_at = excluded.updated_at, by_user = 1`
    )
    .run(credentialId, accountNumber, balance);
}

/**
 * What moved a shekel account since its balance was reported: rows dated
 * after that day (a file imported without a balance), and anything the user
 * typed in since. Once the bank reports again, its figure has them all.
 */
const SINCE_REPORTED_SQL = `
  CASE WHEN b.currency = 'ILS' THEN COALESCE((
    SELECT SUM(t.charged_amount) FROM transactions t
    WHERE t.credential_id = b.credential_id AND t.account_number = b.account_number
      AND t.status = 'completed'
      AND date(t.date, 'localtime') <= date('now', 'localtime')
      AND ((t.is_manual = 1 AND t.created_at > b.updated_at)
        OR (t.is_manual = 0 AND date(t.date, 'localtime') > date(b.updated_at, 'localtime')))
  ), 0) ELSE 0 END`;

/** The balance of every bank account and manual account in the workspace (and the selected accounts, if any). */
export function listAccountBalances(workspaceId: number): AccountBalanceRow[] {
  const rows = getDb()
    .prepare(
      `SELECT b.credential_id, c.provider, c.label, b.account_number, b.balance + ${SINCE_REPORTED_SQL} AS balance,
              b.currency, b.savings, b.updated_at, b.by_user
       FROM account_balances b
       JOIN bank_credentials c ON c.id = b.credential_id
       WHERE c.workspace_id = ? AND ${scopeSql("b")}
       ORDER BY c.id, b.savings, b.currency != 'ILS', b.account_number`
    )
    .all(workspaceId) as Array<{
    credential_id: number;
    provider: string;
    label: string | null;
    account_number: string;
    balance: number;
    currency: string;
    savings: number;
    updated_at: string;
    by_user: number;
  }>;
  const banks = rows.map((r) => ({
    credentialId: r.credential_id,
    provider: r.provider,
    label: r.label,
    accountNumber: r.account_number,
    balance: r.balance,
    currency: r.currency,
    savings: r.savings === 1,
    updatedAt: r.updated_at,
    manual: false,
    byUser: r.by_user === 1,
  }));

  const inScope = new Set(
    getDb()
      .prepare(`SELECT c.credential_id FROM (SELECT id AS credential_id, '${MANUAL_ACCOUNT_NUMBER}' AS account_number
                FROM bank_credentials WHERE workspace_id = ? AND provider = '${MANUAL_PROVIDER}') c
                WHERE ${scopeSql("c")}`)
      .pluck()
      .all(workspaceId) as number[]
  );
  const now = new Date().toISOString().replace("T", " ").slice(0, 19);
  const byHand = listManualAccounts(workspaceId)
    .filter((a) => inScope.has(a.id))
    .map((a) => ({
      credentialId: a.id,
      provider: MANUAL_PROVIDER,
      label: a.label,
      accountNumber: MANUAL_ACCOUNT_NUMBER,
      balance: a.balance,
      currency: "ILS",
      savings: a.purpose !== "spending",
      updatedAt: now,
      manual: true,
      byUser: false,
    }));
  return [...banks, ...byHand];
}
