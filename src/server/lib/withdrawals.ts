import "server-only";

import crypto from "crypto";
import { getDb } from "../db";
import { MANUAL_ACCOUNT_NUMBER, MANUAL_PROVIDER } from "@/lib/types";
import { detectKind } from "./transfers";
import { manualSyncRunId } from "./manual-run";

/**
 * Taking cash out of a machine doesn't spend it: the money moves from the
 * bank to the wallet, and is spent when the user notes what they bought. For
 * a wallet that takes withdrawals, each one the bank reports becomes a
 * transfer with a matching deposit in the wallet.
 */
const WITHDRAWAL_PATTERNS: readonly RegExp[] = [
  /כספומט/,
  /משיכת\s*מזומנ?ים?/,
  /משיכת\s*מזומן/,
  /משיכה\s*מ?מכשיר/,
  /בנקט/,
  /\bATM\b/i,
  /cash\s*withdrawal/i,
];

/** The seeded category for withdrawals, for banks that word them differently. */
const WITHDRAWAL_CATEGORY = "Cash & ATM";

/** A withdrawal typed in by hand and the bank's own row can be this far apart. */
const MATCH_DAYS = 4;

export function looksLikeWithdrawal(description: string): boolean {
  return WITHDRAWAL_PATTERNS.some((p) => p.test(description));
}

export interface BankRow {
  id: number;
  credential_id: number | null;
  date: string;
  processed_date: string;
  charged_amount: number;
  description: string;
}

export interface LinkTarget {
  credentialId: number;
  accountNumber: string;
  provider: string;
}

/** Adds the wallet's half of a transfer whose other half is `bank`, and stops counting `bank` as spending. */
export function linkToWallet(workspaceId: number, bank: BankRow, walletId: number): void {
  linkToAccount(workspaceId, bank, { credentialId: walletId, accountNumber: MANUAL_ACCOUNT_NUMBER, provider: MANUAL_PROVIDER });
}

/** The same for any of the user's accounts. What left the bank arrives there, and the other way around. */
export function linkToAccount(workspaceId: number, bank: BankRow, to: LinkTarget): void {
  const db = getDb();
  const amount = -bank.charged_amount;
  db.prepare(
    `INSERT INTO transactions (
       workspace_id, account_number, date, processed_date, original_amount, original_currency,
       charged_amount, charged_currency, description, type, status, provider, credential_id,
       sync_run_id, dedup_hash, kind, is_manual, transfer_of, created_at
     ) VALUES (?, ?, ?, ?, ?, 'ILS', ?, 'ILS', ?, 'normal', 'completed', ?, ?, ?, ?, 'transfer', 1, ?, datetime(?))`
  ).run(
    workspaceId,
    to.accountNumber,
    bank.date,
    bank.date,
    amount,
    amount,
    bank.description,
    to.provider,
    to.credentialId,
    manualSyncRunId(workspaceId),
    `manual:${crypto.randomUUID()}`,
    bank.id,
    // As old as the payment: a balance given later that day includes it.
    bank.date
  );
  db.prepare(
    `UPDATE transactions SET kind = 'transfer', needs_review = 0, wallet_declined = 0, updated_at = datetime('now')
     WHERE id = ?`
  ).run(bank.id);
}

/** Undoes linkToWallet for one bank row: the deposit goes and the row counts as it did before. */
export function unlinkFromWallet(bankRowId: number, declined: boolean): void {
  const db = getDb();
  const row = db
    .prepare("SELECT description, provider, charged_amount AS amount FROM transactions WHERE id = ? AND is_manual = 0")
    .get(bankRowId) as { description: string; provider: string; amount: number } | undefined;
  if (!row) return;
  db.prepare("DELETE FROM transactions WHERE transfer_of = ? AND is_manual = 1").run(bankRowId);
  db.prepare(
    "UPDATE transactions SET kind = ?, wallet_declined = ?, updated_at = datetime('now') WHERE id = ?"
  ).run(detectKind(row.description, row.provider, row.amount), declined ? 1 : 0, bankRowId);
}

/** Links withdrawals that have no wallet deposit yet. Safe to run any time. Returns how many were linked. */
export function reconcileWithdrawals(workspaceId: number): number {
  const db = getDb();
  const wallet = db
    .prepare(
      `SELECT m.credential_id AS id, m.opening_date AS openingDate
       FROM manual_accounts m JOIN bank_credentials c ON c.id = m.credential_id
       WHERE c.workspace_id = ? AND m.takes_withdrawals = 1
       ORDER BY m.credential_id LIMIT 1`
    )
    .get(workspaceId) as { id: number; openingDate: string } | undefined;

  // Without a wallet to receive them, a withdrawal the user typed in as a
  // transfer to any manual account still takes over the bank's row below.
  const rows = db
    .prepare(
      `SELECT t.id, t.credential_id, t.date, t.processed_date, t.charged_amount, t.description,
              c.name AS category
       FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.workspace_id = ? AND t.is_manual = 0 AND t.status = 'completed'
         AND t.charged_amount < 0 AND t.kind = 'expense' AND t.is_excluded = 0
         AND t.wallet_declined = 0 AND t.card_bill_credential_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM transactions d WHERE d.transfer_of = t.id)
       ORDER BY t.date`
    )
    .all(workspaceId) as (BankRow & { category: string | null })[];

  const typedIn = db.prepare(
    `SELECT m.id FROM transactions m
     WHERE m.workspace_id = ? AND m.is_manual = 1 AND m.kind = 'transfer' AND m.transfer_of IS NULL
       AND m.credential_id = ? AND ABS(m.charged_amount - ?) < 0.01
       AND ABS(julianday(date(m.date, 'localtime')) - julianday(date(?, 'localtime'))) <= ${MATCH_DAYS}
     ORDER BY ABS(julianday(m.date) - julianday(?)) LIMIT 1`
  );

  let linked = 0;
  db.transaction(() => {
    for (const row of rows) {
      if (!looksLikeWithdrawal(row.description) && row.category !== WITHDRAWAL_CATEGORY) continue;
      const typed = typedIn.get(workspaceId, row.credential_id, row.charged_amount, row.date, row.date) as
        | { id: number }
        | undefined;
      if (typed) {
        // The user already noted this one: their deposit now belongs to the
        // bank's row, and the stand-in for that row goes.
        db.prepare("UPDATE transactions SET transfer_of = ? WHERE transfer_of = ?").run(row.id, typed.id);
        db.prepare("DELETE FROM transactions WHERE id = ?").run(typed.id);
        db.prepare("UPDATE transactions SET kind = 'transfer', needs_review = 0 WHERE id = ?").run(row.id);
        linked++;
        continue;
      }
      if (!wallet) continue;
      const day = new Date(row.date);
      const local = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
      if (local < wallet.openingDate) continue;
      linkToWallet(workspaceId, row, wallet.id);
      linked++;
    }
  })();
  return linked;
}
