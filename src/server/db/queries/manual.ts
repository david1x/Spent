import "server-only";

import crypto from "crypto";
import { getDb } from "../index";
import {
  MANUAL_ACCOUNT_NUMBER,
  MANUAL_PROVIDER,
  type ManualAccount,
  type ManualMatch,
  type ManualTransactionInput,
} from "@/lib/types";
import { parseISODay, toISODay } from "@/lib/period";
import { isCardProvider, isBankAccountProvider } from "../../lib/card-bills";
import { manualSyncRunId } from "../../lib/manual-run";
import { reconcileAssets } from "../../lib/asset-links";
import { assetBook } from "../../lib/asset-value";
import { linkToWallet, reconcileWithdrawals, unlinkFromWallet } from "../../lib/withdrawals";
import { addMonths } from "../../insights/math";
import { getBankCredentialMeta, saveBankCredentials, deleteBankCredentials } from "./bank-credentials";
import { DISPLAY_NAME_MAX, NOTE_MAX } from "./transactions";
import { saveTypedBalance } from "./balances";

/** A problem with what the user typed; the message key is shown translated. */
export class ManualError extends Error {
  constructor(
    public code:
      | "invalidAmount"
      | "invalidDate"
      | "invalidAccount"
      | "invalidCategory"
      | "invalidDescription"
      | "sameAccount"
      | "nameTaken"
      | "invalidName"
      | "notFound"
      | "notManual"
      | "linkedToBank"
      | "invalidSplit"
      | "invalidGoal",
    message: string
  ) {
    super(message);
  }
}

export const MAX_AMOUNT = 100_000_000;
export const round2 = (n: number) => Math.round(n * 100) / 100;

export function parseDay(value: unknown): Date {
  const day = typeof value === "string" ? parseISODay(value) : null;
  // parseISODay lets 2026-02-31 roll into March.
  if (!day || toISODay(day) !== value || day.getFullYear() < 1990 || day.getFullYear() > 2100) {
    throw new ManualError("invalidDate", "Pick a valid date.");
  }
  return day;
}

// ---------------------------------------------------------------------------
// Accounts

/** Opening balance plus every completed row since the opening day, up to today. */
export const MANUAL_BALANCE_SQL = `
  m.opening_balance + COALESCE((
    SELECT SUM(t.charged_amount) FROM transactions t
    WHERE t.credential_id = m.credential_id AND t.status = 'completed'
      AND date(t.date, 'localtime') >= m.opening_date
      AND date(t.date, 'localtime') <= date('now', 'localtime')
  ), 0)`;

/** Every account kept by hand. Those with a purpose other than spending are savings and investments. */
export function listManualAccounts(workspaceId: number): ManualAccount[] {
  const rows = getDb()
    .prepare(
      `SELECT c.id, c.label, m.opening_balance AS openingBalance, m.opening_date AS openingDate,
              m.is_cash AS isCash, m.takes_withdrawals AS takesWithdrawals, m.purpose,
              m.opening_put_in AS openingPutIn, m.opening_set_at AS openingSetAt,
              ${MANUAL_BALANCE_SQL} AS balance,
              (SELECT COUNT(*) FROM transactions t WHERE t.credential_id = c.id) AS transactionCount
       FROM manual_accounts m JOIN bank_credentials c ON c.id = m.credential_id
       WHERE c.workspace_id = ?
       ORDER BY c.id`
    )
    .all(workspaceId) as (Omit<ManualAccount, "isCash" | "takesWithdrawals"> & {
    isCash: number;
    takesWithdrawals: number;
    openingPutIn: number | null;
    openingSetAt: string | null;
  })[];
  return rows.map(({ openingPutIn, openingSetAt, ...r }) => ({
    ...r,
    // Savings and investments go by the last value given, not only by what moved.
    balance: round2(r.purpose === "spending" ? r.balance : assetBook(r.id, { ...r, openingPutIn, openingSetAt }).value),
    isCash: r.isCash === 1,
    takesWithdrawals: r.takesWithdrawals === 1,
  }));
}

export interface ManualAccountInput {
  label: string;
  openingBalance: number;
  openingDate: string;
  isCash: boolean;
  takesWithdrawals: boolean;
}

export function checkName(workspaceId: number, raw: unknown, id?: number): string {
  const label = typeof raw === "string" ? raw.trim().slice(0, 60) : "";
  if (!label) throw new ManualError("invalidName", "Give the account a name.");
  const clash = getDb()
    .prepare("SELECT 1 FROM bank_credentials WHERE workspace_id = ? AND provider = ? AND label = ? AND id IS NOT ?")
    .get(workspaceId, MANUAL_PROVIDER, label, id ?? null);
  if (clash) throw new ManualError("nameTaken", "You already have an account with that name.");
  return label;
}

function checkAccount(workspaceId: number, input: ManualAccountInput, id?: number): ManualAccountInput {
  const label = checkName(workspaceId, input.label, id);
  if (typeof input.openingBalance !== "number" || !Number.isFinite(input.openingBalance) || Math.abs(input.openingBalance) > MAX_AMOUNT) {
    throw new ManualError("invalidAmount", "Enter a valid balance.");
  }
  parseDay(input.openingDate);
  return { ...input, label, openingBalance: round2(input.openingBalance) };
}

/** Withdrawals go to one wallet at a time. */
function onlyWallet(workspaceId: number, id: number): void {
  getDb()
    .prepare(
      `UPDATE manual_accounts SET takes_withdrawals = 0
       WHERE credential_id != ? AND credential_id IN (SELECT id FROM bank_credentials WHERE workspace_id = ?)`
    )
    .run(id, workspaceId);
}

export function createManualAccount(workspaceId: number, raw: ManualAccountInput): number {
  const input = checkAccount(workspaceId, raw);
  const db = getDb();
  const id = db.transaction(() => {
    const newId = saveBankCredentials(workspaceId, MANUAL_PROVIDER, {}, { label: input.label });
    db.prepare(
      `INSERT INTO manual_accounts (credential_id, opening_balance, opening_date, is_cash, takes_withdrawals)
       VALUES (?, ?, ?, ?, ?)`
    ).run(newId, input.openingBalance, input.openingDate, input.isCash ? 1 : 0, input.takesWithdrawals ? 1 : 0);
    if (input.takesWithdrawals) onlyWallet(workspaceId, newId);
    return newId;
  })();
  reconcileWithdrawals(workspaceId);
  return id;
}

function isManualAccount(workspaceId: number, id: number): boolean {
  return getBankCredentialMeta(workspaceId, id)?.provider === MANUAL_PROVIDER;
}

/** Bank withdrawals that currently arrive in this wallet. */
function withdrawalsInto(walletId: number): number[] {
  return getDb()
    .prepare(
      `SELECT b.id FROM transactions d JOIN transactions b ON b.id = d.transfer_of
       WHERE d.credential_id = ? AND b.is_manual = 0`
    )
    .pluck()
    .all(walletId) as number[];
}

export function updateManualAccount(workspaceId: number, id: number, raw: ManualAccountInput): void {
  if (!isManualAccount(workspaceId, id)) throw new ManualError("notFound", "That account no longer exists.");
  const input = checkAccount(workspaceId, raw, id);
  const db = getDb();
  db.transaction(() => {
    const before = db
      .prepare("SELECT takes_withdrawals AS takes, opening_date AS openingDate FROM manual_accounts WHERE credential_id = ?")
      .get(id) as { takes: number; openingDate: string };
    db.prepare("UPDATE bank_credentials SET label = ?, updated_at = datetime('now') WHERE id = ?").run(input.label, id);
    db.prepare(
      `UPDATE manual_accounts SET opening_balance = ?, opening_date = ?, is_cash = ?, takes_withdrawals = ?
       WHERE credential_id = ?`
    ).run(input.openingBalance, input.openingDate, input.isCash ? 1 : 0, input.takesWithdrawals ? 1 : 0, id);
    if (input.takesWithdrawals) onlyWallet(workspaceId, id);
    // Turned off, or starting later: withdrawals it no longer covers count as spending again.
    const turnedOff = before.takes === 1 && !input.takesWithdrawals;
    if (turnedOff || input.openingDate > before.openingDate) {
      const covered = db.prepare("SELECT date(date, 'localtime') >= ? FROM transactions WHERE id = ?").pluck();
      for (const bankId of withdrawalsInto(id)) {
        if (turnedOff || covered.get(input.openingDate, bankId) !== 1) unlinkFromWallet(bankId, false);
      }
    }
  })();
  reconcileWithdrawals(workspaceId);
}

/** Removes the account and what was typed into it. Bank rows it was linked to stay and count as before. */
export function deleteManualAccount(workspaceId: number, id: number): void {
  if (!isManualAccount(workspaceId, id)) throw new ManualError("notFound", "That account no longer exists.");
  const db = getDb();
  db.transaction(() => {
    for (const bankId of withdrawalsInto(id)) unlinkFromWallet(bankId, false);
    // A transfer to another manual account takes both halves with it.
    db.prepare(
      `DELETE FROM transactions WHERE is_manual = 1 AND id IN (
         SELECT transfer_of FROM transactions WHERE credential_id = ? AND transfer_of IS NOT NULL)`
    ).run(id);
    db.prepare("DELETE FROM transactions WHERE credential_id = ?").run(id);
    deleteBankCredentials(workspaceId, id);
  })();
}

// ---------------------------------------------------------------------------
// Transactions

interface Account {
  credentialId: number;
  provider: string;
  accountNumber: string;
}

export function resolveAccount(workspaceId: number, credentialId: unknown, accountNumber: unknown): Account {
  const db = getDb();
  const id = Number(credentialId);
  const own = Number.isInteger(id) ? getBankCredentialMeta(workspaceId, id) : null;
  // A card moved in from another workspace's login has rows here but no login.
  const provider =
    own?.provider ??
    (
      db
        .prepare(
          `SELECT c.provider FROM card_workspace_routes r JOIN bank_credentials c ON c.id = r.credential_id
           WHERE r.workspace_id = ? AND r.credential_id = ? AND r.account_number = ?`
        )
        .get(workspaceId, id, String(accountNumber ?? "")) as { provider: string } | undefined
    )?.provider;
  if (!provider) throw new ManualError("invalidAccount", "Pick an account.");
  if (provider === MANUAL_PROVIDER) {
    return { credentialId: id, provider, accountNumber: MANUAL_ACCOUNT_NUMBER };
  }
  const known = db
    .prepare(
      `SELECT account_number FROM transactions WHERE workspace_id = ? AND credential_id = ? AND is_manual = 0
       GROUP BY account_number ORDER BY COUNT(*) DESC`
    )
    .pluck()
    .all(workspaceId, id) as string[];
  const asked = typeof accountNumber === "string" ? accountNumber : "";
  // An account can report a balance before it has any transactions.
  const reported = db
    .prepare("SELECT 1 FROM account_balances WHERE credential_id = ? AND account_number = ?")
    .get(id, asked);
  return { credentialId: id, provider, accountNumber: known.includes(asked) || reported ? asked : (known[0] ?? "imported") };
}

/**
 * When a purchase leaves the bank: the same day, except on a card, where it
 * waits for the statement. Purchases the card reported around that day say
 * which statement; failing that, the card's next billing day.
 */
function chargeDate(workspaceId: number, account: Account, day: Date): string {
  if (!isCardProvider(account.provider)) return day.toISOString();
  const db = getDb();
  const near = db
    .prepare(
      `SELECT processed_date FROM transactions
       WHERE workspace_id = ? AND credential_id = ? AND account_number = ? AND is_manual = 0
         AND status = 'completed' AND processed_date > ?
         AND ABS(julianday(date) - julianday(?)) <= 10
       ORDER BY ABS(julianday(date) - julianday(?)) LIMIT 1`
    )
    .pluck()
    .get(workspaceId, account.credentialId, account.accountNumber, day.toISOString(), day.toISOString(), day.toISOString()) as
    | string
    | undefined;
  if (near) return near;
  const last = db
    .prepare(
      `SELECT MAX(processed_date) FROM transactions
       WHERE workspace_id = ? AND credential_id = ? AND account_number = ? AND is_manual = 0 AND status = 'completed'`
    )
    .pluck()
    .get(workspaceId, account.credentialId, account.accountNumber) as string | null;
  const from = toISODay(day);
  let bill = last ? toISODay(new Date(last)) : `${from.slice(0, 7)}-10`;
  for (let i = 0; i < 36 && bill <= from; i++) bill = addMonths(bill, 1);
  return (parseISODay(bill) ?? day).toISOString();
}

export function isAssetAccount(credentialId: number): boolean {
  return (
    getDb().prepare("SELECT 1 FROM manual_accounts WHERE credential_id = ? AND purpose != 'spending'").get(credentialId) != null
  );
}

interface CheckedInput {
  type: ManualTransactionInput["type"];
  amount: number;
  day: Date;
  from: Account;
  to: Account | null;
  categoryId: number | null;
  description: string;
  auto: boolean;
  note: string | null;
}

function checkInput(workspaceId: number, input: ManualTransactionInput): CheckedInput {
  if (input.type !== "expense" && input.type !== "income" && input.type !== "transfer") {
    throw new ManualError("notFound", "Unknown transaction type.");
  }
  if (typeof input.amount !== "number" || !Number.isFinite(input.amount) || round2(input.amount) <= 0 || input.amount > MAX_AMOUNT) {
    throw new ManualError("invalidAmount", "Enter an amount above zero.");
  }
  const day = parseDay(input.date);
  const from = resolveAccount(workspaceId, input.credentialId, input.accountNumber);
  let to: Account | null = null;
  if (input.type === "transfer") {
    to = resolveAccount(workspaceId, input.toCredentialId, input.toAccountNumber);
    if (to.credentialId === from.credentialId && to.accountNumber === from.accountNumber) {
      throw new ManualError("sameAccount", "Pick two different accounts.");
    }
    // Money put on a card is a bill payment, which the bank's own row covers.
    if (!isBankAccountProvider(from.provider) || !isBankAccountProvider(to.provider)) {
      throw new ManualError("invalidAccount", "Transfers go between bank accounts and wallets.");
    }
  }
  // Money leaves savings by moving back to a bank or wallet, and is spent from there.
  if (input.type !== "transfer" && isAssetAccount(from.credentialId)) {
    throw new ManualError("invalidAccount", "Pick an account you spend from.");
  }
  let categoryId: number | null = null;
  if (input.type !== "transfer" && input.categoryId != null) {
    const ok = getDb()
      .prepare("SELECT 1 FROM categories WHERE workspace_id = ? AND id = ? AND kind = ?")
      .get(workspaceId, input.categoryId, input.type);
    if (!ok) throw new ManualError("invalidCategory", "Pick a category.");
    categoryId = input.categoryId;
  }
  const description =
    typeof input.description === "string" ? input.description.replace(/\s+/g, " ").trim().slice(0, DISPLAY_NAME_MAX) : "";
  if (!description) throw new ManualError("invalidDescription", "Add a description.");
  const note = typeof input.note === "string" ? input.note.trim().slice(0, NOTE_MAX) || null : null;
  return { type: input.type, amount: round2(input.amount), day, from, to, categoryId, description, auto: input.autoDescription === true, note };
}

function insertRow(
  workspaceId: number,
  c: CheckedInput,
  account: Account,
  signed: number,
  transferOf: number | null
): number {
  return Number(
    getDb()
      .prepare(
        `INSERT INTO transactions (
           workspace_id, account_number, date, processed_date, original_amount, original_currency,
           charged_amount, charged_currency, description, note, type, status, identifier,
           category_id, category_source, provider, credential_id, sync_run_id, dedup_hash, kind,
           is_manual, transfer_of
         ) VALUES (?, ?, ?, ?, ?, 'ILS', ?, 'ILS', ?, ?, 'normal', 'completed', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(
        workspaceId,
        account.accountNumber,
        c.day.toISOString(),
        chargeDate(workspaceId, account, c.day),
        signed,
        signed,
        c.description,
        c.note,
        c.auto ? "auto" : null,
        c.categoryId,
        c.categoryId != null ? "user" : null,
        account.provider,
        account.credentialId,
        manualSyncRunId(workspaceId),
        `manual:${crypto.randomUUID()}`,
        c.type,
        transferOf
      ).lastInsertRowid
  );
}

function insertChecked(workspaceId: number, c: CheckedInput): number {
  if (c.type === "transfer" && c.to) {
    const out = insertRow(workspaceId, c, c.from, -c.amount, null);
    insertRow(workspaceId, c, c.to, c.amount, out);
    return out;
  }
  return insertRow(workspaceId, c, c.from, c.type === "income" ? c.amount : -c.amount, null);
}

export function createManualTransaction(workspaceId: number, input: ManualTransactionInput): number {
  const checked = checkInput(workspaceId, input);
  const id = getDb().transaction(() => insertChecked(workspaceId, checked))();
  // The bank may have reported this one already.
  if (checked.type === "transfer") reconcileTransfers(workspaceId);
  return id;
}

function reconcileTransfers(workspaceId: number): void {
  reconcileAssets(workspaceId);
  reconcileWithdrawals(workspaceId);
}

/**
 * Money that reached a savings or investment account without passing through
 * any account here, like an employer's pension payment: one half of a
 * transfer, so it's neither income nor spending.
 */
export function createOutsideFlow(
  workspaceId: number,
  credentialId: number,
  flow: { signed: number; day: Date; description: string; note: string | null }
): number {
  const account = { credentialId, provider: MANUAL_PROVIDER, accountNumber: MANUAL_ACCOUNT_NUMBER };
  return insertRow(
    workspaceId,
    { type: "transfer", amount: Math.abs(flow.signed), day: flow.day, from: account, to: null, categoryId: null, description: flow.description, auto: true, note: flow.note },
    account,
    flow.signed,
    null
  );
}

interface ManualRow {
  id: number;
  kind: string;
  transfer_of: number | null;
  is_manual: number;
}

function loadManual(workspaceId: number, id: number): ManualRow {
  const row = getDb()
    .prepare("SELECT id, kind, transfer_of, is_manual FROM transactions WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, id) as ManualRow | undefined;
  if (!row) throw new ManualError("notFound", "That transaction no longer exists.");
  if (row.is_manual !== 1) throw new ManualError("notManual", "Only transactions you added yourself can be changed.");
  return row;
}

/** The bank's row when this is the wallet half of a withdrawal the bank reported. */
function bankHalf(row: ManualRow): number | null {
  if (row.transfer_of == null) return null;
  const other = getDb().prepare("SELECT id, is_manual FROM transactions WHERE id = ?").get(row.transfer_of) as
    | { id: number; is_manual: number }
    | undefined;
  return other && other.is_manual === 0 ? other.id : null;
}

export function updateManualTransaction(workspaceId: number, id: number, input: ManualTransactionInput): number {
  const checked = checkInput(workspaceId, input);
  const db = getDb();
  const result = db.transaction(() => {
    const row = loadManual(workspaceId, id);
    if (bankHalf(row) !== null) {
      throw new ManualError("linkedToBank", "This came from a bank withdrawal. Change it on the bank's row.");
    }
    if (row.kind === "transfer" || checked.type === "transfer") {
      // Two rows either way, so the simplest correct edit is a fresh pair.
      db.prepare("DELETE FROM transactions WHERE id = ?").run(row.transfer_of ?? row.id);
      return insertChecked(workspaceId, checked);
    }
    const signed = checked.type === "income" ? checked.amount : -checked.amount;
    db.prepare(
      `UPDATE transactions SET
         account_number = ?, provider = ?, credential_id = ?, date = ?, processed_date = ?,
         original_amount = ?, charged_amount = ?, description = ?, note = ?, identifier = ?, kind = ?,
         category_id = ?, category_source = ?, needs_review = 0, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      checked.from.accountNumber,
      checked.from.provider,
      checked.from.credentialId,
      checked.day.toISOString(),
      chargeDate(workspaceId, checked.from, checked.day),
      signed,
      signed,
      checked.description,
      checked.note,
      checked.auto ? "auto" : null,
      checked.type,
      checked.categoryId,
      checked.categoryId != null ? "user" : null,
      id
    );
    // A split is between spending categories; income has none of those, and
    // picking another category means one category.
    const main = db.prepare("SELECT category_id FROM transaction_splits WHERE transaction_id = ? ORDER BY amount DESC, id LIMIT 1").pluck().get(id);
    if (main !== undefined && (checked.type !== "expense" || main !== checked.categoryId)) {
      db.prepare("DELETE FROM transaction_splits WHERE transaction_id = ?").run(id);
    }
    return id;
  })();
  if (checked.type === "transfer") reconcileTransfers(workspaceId);
  return result;
}

/** Deletes a typed-in transaction (both halves of a transfer). A wallet deposit gives its withdrawal back to spending. */
export function deleteManualTransaction(workspaceId: number, id: number): void {
  getDb().transaction(() => {
    const row = loadManual(workspaceId, id);
    const bank = bankHalf(row);
    if (bank !== null) return unlinkFromWallet(bank, true);
    getDb().prepare("DELETE FROM transactions WHERE id = ?").run(row.transfer_of ?? row.id);
  })();
}

// ---------------------------------------------------------------------------
// The same purchase, typed in and then reported by the bank

/** Days between the day the user noted and the day the bank gives it. */
const MATCH_DAYS = 4;

interface MatchRow {
  mId: number;
  mDate: string;
  mDescription: string;
  mLabel: string | null;
  bId: number;
  bDate: string;
  bDescription: string;
  bLabel: string | null;
  bProvider: string;
  amount: number;
}

/**
 * Typed-in transactions on a synced account with a bank row for the same
 * amount around the same day. Purchases from a wallet kept by hand are left
 * alone: no bank ever reports those. Each row is offered once.
 */
export function listManualMatches(workspaceId: number): ManualMatch[] {
  const rows = getDb()
    .prepare(
      `SELECT m.id AS mId, m.date AS mDate, m.description AS mDescription, mc.label AS mLabel,
              b.id AS bId, b.date AS bDate, COALESCE(b.display_name, b.description) AS bDescription,
              bc.label AS bLabel, b.provider AS bProvider, b.charged_amount AS amount
       FROM transactions m
       JOIN transactions b ON b.workspace_id = m.workspace_id AND b.is_manual = 0
         AND ABS(b.charged_amount - m.charged_amount) < 0.01
         AND ABS(julianday(date(b.date, 'localtime')) - julianday(date(m.date, 'localtime'))) <= ${MATCH_DAYS}
       LEFT JOIN bank_credentials mc ON mc.id = m.credential_id
       LEFT JOIN bank_credentials bc ON bc.id = b.credential_id
       WHERE m.workspace_id = ? AND m.is_manual = 1 AND m.transfer_of IS NULL
         AND m.provider != '${MANUAL_PROVIDER}'
         AND NOT EXISTS (SELECT 1 FROM transactions d WHERE d.transfer_of = b.id)
         AND NOT EXISTS (SELECT 1 FROM manual_match_dismissals x WHERE x.manual_id = m.id AND x.bank_id = b.id)
       ORDER BY (b.credential_id = m.credential_id) DESC,
                ABS(julianday(b.date) - julianday(m.date)), m.id, b.id`
    )
    .all(workspaceId) as MatchRow[];
  const used = new Set<number>();
  const out: ManualMatch[] = [];
  for (const r of rows) {
    if (used.has(r.mId) || used.has(r.bId)) continue;
    used.add(r.mId);
    used.add(r.bId);
    out.push({
      manual: { id: r.mId, date: r.mDate, description: r.mDescription, amount: r.amount, accountLabel: r.mLabel },
      bank: { id: r.bId, date: r.bDate, description: r.bDescription, amount: r.amount, accountLabel: r.bLabel, provider: r.bProvider },
    });
  }
  return out;
}

function assertPair(workspaceId: number, manualId: number, bankId: number): void {
  loadManual(workspaceId, manualId);
  const bank = getDb()
    .prepare("SELECT is_manual FROM transactions WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, bankId) as { is_manual: number } | undefined;
  if (!bank || bank.is_manual !== 0) throw new ManualError("notFound", "That transaction no longer exists.");
}

export function dismissManualMatch(workspaceId: number, manualId: number, bankId: number): void {
  assertPair(workspaceId, manualId, bankId);
  getDb()
    .prepare("INSERT OR IGNORE INTO manual_match_dismissals (manual_id, bank_id) VALUES (?, ?)")
    .run(manualId, bankId);
}

/** Keeps the bank's row, gives it everything the user set on the typed-in one, and removes that one. */
export function mergeManualMatch(workspaceId: number, manualId: number, bankId: number): void {
  const db = getDb();
  db.transaction(() => {
    assertPair(workspaceId, manualId, bankId);
    const m = db
      .prepare(
        `SELECT description, identifier, display_name, note, category_id, category_source, is_excluded, spread_months, kind
         FROM transactions WHERE id = ?`
      )
      .get(manualId) as {
      description: string;
      identifier: string | null;
      display_name: string | null;
      note: string | null;
      category_id: number | null;
      category_source: string | null;
      is_excluded: number;
      spread_months: number | null;
      kind: string;
    };
    const typedName = m.display_name ?? (m.identifier === "auto" ? null : m.description);
    db.prepare(
      `UPDATE transactions SET display_name = COALESCE(display_name, ?), note = COALESCE(note, ?),
         spread_months = CASE WHEN type = 'installments' THEN spread_months ELSE COALESCE(spread_months, ?) END,
         is_excluded = MAX(is_excluded, ?), updated_at = datetime('now')
       WHERE id = ?`
    ).run(typedName, m.note, m.spread_months, m.is_excluded, bankId);
    if (m.category_id != null && m.category_source === "user") {
      db.prepare(
        "UPDATE transactions SET category_id = ?, category_source = 'user', needs_review = 0, ai_confidence = NULL WHERE id = ?"
      ).run(m.category_id, bankId);
    }
    if (!db.prepare("SELECT 1 FROM transaction_splits WHERE transaction_id = ?").get(bankId)) {
      db.prepare("UPDATE transaction_splits SET transaction_id = ? WHERE transaction_id = ?").run(bankId, manualId);
    }
    if (m.kind === "transfer") {
      db.prepare("UPDATE transactions SET transfer_of = ? WHERE transfer_of = ?").run(bankId, manualId);
      db.prepare("UPDATE transactions SET kind = 'transfer' WHERE id = ?").run(bankId);
    }
    db.prepare("DELETE FROM transactions WHERE id = ?").run(manualId);
  })();
}

// ---------------------------------------------------------------------------
// Withdrawals the user sends to a wallet, or takes back, one at a time

function loadBankRow(workspaceId: number, id: number) {
  const row = getDb()
    .prepare(
      `SELECT id, credential_id, date, processed_date, charged_amount, description, is_manual
       FROM transactions WHERE workspace_id = ? AND id = ?`
    )
    .get(workspaceId, id) as (Parameters<typeof linkToWallet>[1] & { is_manual: number }) | undefined;
  if (!row || row.is_manual === 1) {
    throw new ManualError("notFound", "That transaction no longer exists.");
  }
  return row;
}

export function sendToWallet(workspaceId: number, id: number, walletId: number): void {
  const row = loadBankRow(workspaceId, id);
  if (row.charged_amount >= 0) throw new ManualError("notFound", "That transaction isn't money out.");
  if (!Number.isInteger(walletId) || !isManualAccount(workspaceId, walletId)) {
    throw new ManualError("invalidAccount", "Pick an account.");
  }
  getDb().transaction(() => {
    unlinkFromWallet(id, false);
    linkToWallet(workspaceId, row, walletId);
  })();
}

export function takeBackFromWallet(workspaceId: number, id: number): void {
  loadBankRow(workspaceId, id);
  getDb().transaction(() => unlinkFromWallet(id, true))();
}

/** What's in a bank account now, for a bank that doesn't report it (rows come from files). */
export function setTypedBalance(workspaceId: number, credentialId: number, accountNumber: unknown, balance: unknown): void {
  const account = resolveAccount(workspaceId, credentialId, accountNumber);
  if (account.provider === MANUAL_PROVIDER || !isBankAccountProvider(account.provider)) {
    throw new ManualError("invalidAccount", "Pick an account.");
  }
  if (typeof balance !== "number" || !Number.isFinite(balance) || Math.abs(balance) > MAX_AMOUNT) {
    throw new ManualError("invalidAmount", "Enter a valid balance.");
  }
  saveTypedBalance(account.credentialId, account.accountNumber, round2(balance));
}

/**
 * Lines several accounts up with what they really hold. An account kept by
 * hand has no reported balance to replace, so its opening balance moves by
 * the difference and everything written since stays.
 */
export function alignBalances(workspaceId: number, raw: unknown): void {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) {
    throw new ManualError("invalidAmount", "Enter a valid balance.");
  }
  const db = getDb();
  db.transaction(() => {
    const byHand = new Map(listManualAccounts(workspaceId).filter((a) => a.purpose === "spending").map((a) => [a.id, a]));
    for (const item of raw as { credentialId?: unknown; accountNumber?: unknown; balance?: unknown }[]) {
      const id = Number(item?.credentialId);
      const account = byHand.get(id);
      if (!account) {
        setTypedBalance(workspaceId, id, item?.accountNumber, item?.balance);
        continue;
      }
      if (typeof item.balance !== "number" || !Number.isFinite(item.balance) || Math.abs(item.balance) > MAX_AMOUNT) {
        throw new ManualError("invalidAmount", "Enter a valid balance.");
      }
      db.prepare("UPDATE manual_accounts SET opening_balance = ? WHERE credential_id = ?").run(
        round2(account.openingBalance + item.balance - account.balance),
        id
      );
    }
  })();
}

// ---------------------------------------------------------------------------
// Splits

export const MAX_SPLITS = 12;

/**
 * Shares one transaction between categories. The parts must add up to the
 * whole; an empty list puts it back in one category. The row itself keeps
 * the category with the largest share, for lists and the review queue.
 */
export function setTransactionSplits(workspaceId: number, id: number, parts: { categoryId: number; amount: number }[]): void {
  const db = getDb();
  db.transaction(() => {
    const row = db
      .prepare("SELECT kind, charged_amount AS amount FROM transactions WHERE workspace_id = ? AND id = ?")
      .get(workspaceId, id) as { kind: string; amount: number } | undefined;
    if (!row) throw new ManualError("notFound", "That transaction no longer exists.");
    if (parts.length === 0) {
      db.prepare("DELETE FROM transaction_splits WHERE transaction_id = ?").run(id);
      return;
    }
    if (row.kind === "transfer") throw new ManualError("invalidSplit", "Transfers can't be split.");
    const total = Math.round(Math.abs(row.amount) * 100);
    const cents = parts.map((p) => Math.round(p.amount * 100));
    if (
      parts.length < 2 ||
      parts.length > MAX_SPLITS ||
      cents.some((c) => !Number.isFinite(c) || c <= 0) ||
      cents.reduce((s, c) => s + c, 0) !== total ||
      new Set(parts.map((p) => p.categoryId)).size !== parts.length
    ) {
      throw new ManualError("invalidSplit", "The parts must add up to the full amount.");
    }
    const kind = row.amount > 0 ? "income" : "expense";
    const known = db.prepare("SELECT 1 FROM categories WHERE workspace_id = ? AND id = ? AND kind = ?");
    if (parts.some((p) => !known.get(workspaceId, p.categoryId, kind))) {
      throw new ManualError("invalidCategory", "Pick a category for every part.");
    }
    db.prepare("DELETE FROM transaction_splits WHERE transaction_id = ?").run(id);
    const insert = db.prepare("INSERT INTO transaction_splits (transaction_id, category_id, amount) VALUES (?, ?, ?)");
    parts.forEach((p, i) => insert.run(id, p.categoryId, cents[i] / 100));
    const main = parts.reduce((a, b) => (b.amount > a.amount ? b : a));
    db.prepare(
      `UPDATE transactions SET category_id = ?, category_source = 'user', needs_review = 0, ai_confidence = NULL,
         updated_at = datetime('now') WHERE id = ?`
    ).run(main.categoryId, id);
  })();
}
