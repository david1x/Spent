import "server-only";

import { getDb } from "../index";
import { purposeOf, type AssetFlowInput, type AssetInput, type AssetLinkInput } from "@/lib/assets-types";
import { MANUAL_ACCOUNT_NUMBER, MANUAL_PROVIDER } from "@/lib/types";
import { toISODay } from "@/lib/period";
import { dismissSuggestion, linkPayment } from "../../lib/asset-links";
import type { BankRow } from "../../lib/withdrawals";
import { getBankCredentialMeta, saveBankCredentials } from "./bank-credentials";
import {
  checkName,
  createManualTransaction,
  createOutsideFlow,
  isAssetAccount,
  ManualError,
  MAX_AMOUNT,
  parseDay,
  resolveAccount,
  round2,
} from "./manual";
import { NOTE_MAX } from "./transactions";

/** Savings and investment accounts kept by hand: the accounts, what they're worth, goals, and money in and out. */

function checkAmount(value: unknown, { above = 0, orEqual = true } = {}): number {
  const ok =
    typeof value === "number" && Number.isFinite(value) && value <= MAX_AMOUNT && (orEqual ? value >= above : round2(value) > above);
  if (!ok) throw new ManualError("invalidAmount", "Enter a valid amount.");
  return round2(value);
}

/** Today at the latest: nobody knows what an account will be worth tomorrow. */
function checkPastDay(value: unknown): string {
  parseDay(value);
  if ((value as string) > toISODay(new Date())) throw new ManualError("invalidDate", "Pick a day up to today.");
  return value as string;
}

type Goal = AssetInput["goal"];

function checkGoal(raw: unknown): Goal {
  if (raw == null) return null;
  const { target, targetDay } = raw as { target?: unknown; targetDay?: unknown };
  if (typeof target !== "number" || !Number.isFinite(target) || round2(target) <= 0 || target > MAX_AMOUNT) {
    throw new ManualError("invalidGoal", "Enter a goal above zero.");
  }
  if (targetDay != null) parseDay(targetDay);
  return { target: round2(target), targetDay: (targetDay as string | null) ?? null };
}

function saveGoal(credentialId: number, accountNumber: string, goal: Goal): void {
  const db = getDb();
  if (!goal) {
    db.prepare("DELETE FROM asset_goals WHERE credential_id = ? AND account_number = ?").run(credentialId, accountNumber);
    return;
  }
  db.prepare(
    `INSERT INTO asset_goals (credential_id, account_number, target, target_day) VALUES (?, ?, ?, ?)
     ON CONFLICT(credential_id, account_number) DO UPDATE SET target = excluded.target, target_day = excluded.target_day`
  ).run(credentialId, accountNumber, goal.target, goal.targetDay);
}

function assertAsset(workspaceId: number, id: number): void {
  if (!Number.isInteger(id) || getBankCredentialMeta(workspaceId, id)?.provider !== MANUAL_PROVIDER || !isAssetAccount(id)) {
    throw new ManualError("notFound", "That account no longer exists.");
  }
}

function checkAsset(workspaceId: number, raw: Partial<AssetInput>, id?: number) {
  const purpose = typeof raw.type === "string" ? purposeOf(raw.type) : null;
  if (!purpose) throw new ManualError("invalidAccount", "Pick a kind of account.");
  return {
    purpose,
    type: raw.type as string,
    name: checkName(workspaceId, raw.name, id),
    openingBalance: checkAmount(raw.openingBalance),
    openingDate: checkPastDay(raw.openingDate),
    openingPutIn: raw.openingPutIn == null ? null : checkAmount(raw.openingPutIn),
    goal: checkGoal(raw.goal),
  };
}

export function createAsset(workspaceId: number, raw: Partial<AssetInput>): number {
  const a = checkAsset(workspaceId, raw);
  const db = getDb();
  return db.transaction(() => {
    const id = saveBankCredentials(workspaceId, MANUAL_PROVIDER, {}, { label: a.name });
    db.prepare(
      `INSERT INTO manual_accounts (credential_id, opening_balance, opening_date, is_cash, takes_withdrawals,
         purpose, asset_type, opening_put_in, opening_set_at)
       VALUES (?, ?, ?, 0, 0, ?, ?, ?, datetime('now'))`
    ).run(id, a.openingBalance, a.openingDate, a.purpose, a.type, a.openingPutIn);
    saveGoal(id, MANUAL_ACCOUNT_NUMBER, a.goal);
    return id;
  })();
}

export function updateAsset(workspaceId: number, id: number, raw: Partial<AssetInput>): void {
  assertAsset(workspaceId, id);
  const a = checkAsset(workspaceId, raw, id);
  const db = getDb();
  db.transaction(() => {
    db.prepare("UPDATE bank_credentials SET label = ?, updated_at = datetime('now') WHERE id = ?").run(a.name, id);
    // Only a new opening figure restarts the clock for that day's deposits.
    db.prepare(
      `UPDATE manual_accounts SET purpose = @purpose, asset_type = @type, opening_put_in = @openingPutIn,
         opening_set_at = CASE WHEN opening_balance = @openingBalance AND opening_date = @openingDate
           THEN opening_set_at ELSE datetime('now') END,
         opening_balance = @openingBalance, opening_date = @openingDate
       WHERE credential_id = @id`
    ).run({ purpose: a.purpose, type: a.type, openingPutIn: a.openingPutIn, openingBalance: a.openingBalance, openingDate: a.openingDate, id });
    saveGoal(id, MANUAL_ACCOUNT_NUMBER, a.goal);
  })();
}

/** A goal for any savings account, including one the bank reports. */
export function setAssetGoal(workspaceId: number, credentialId: number, accountNumber: unknown, raw: unknown): void {
  const account = resolveAccount(workspaceId, credentialId, accountNumber);
  const bankSavings = getDb()
    .prepare("SELECT 1 FROM account_balances WHERE credential_id = ? AND account_number = ? AND savings = 1")
    .get(account.credentialId, account.accountNumber);
  if (!bankSavings) assertAsset(workspaceId, account.credentialId);
  saveGoal(account.credentialId, account.accountNumber, checkGoal(raw));
}

/** What the account was worth at the end of `day`. One figure per day; typing another replaces it. */
export function setAssetValue(workspaceId: number, id: number, rawDay: unknown, rawValue: unknown): void {
  assertAsset(workspaceId, id);
  const day = checkPastDay(rawDay);
  const value = checkAmount(rawValue);
  const db = getDb();
  const opening = db.prepare("SELECT opening_date FROM manual_accounts WHERE credential_id = ?").pluck().get(id) as string;
  if (day < opening) throw new ManualError("invalidDate", "Pick a day after the account was opened here.");
  db.prepare(
    `INSERT INTO asset_values (credential_id, account_number, day, value) VALUES (?, ?, ?, ?)
     ON CONFLICT(credential_id, account_number, day) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  ).run(id, MANUAL_ACCOUNT_NUMBER, day, value);
}

export function deleteAssetValue(workspaceId: number, id: number, day: unknown): void {
  assertAsset(workspaceId, id);
  getDb()
    .prepare("DELETE FROM asset_values WHERE credential_id = ? AND account_number = ? AND day = ?")
    .run(id, MANUAL_ACCOUNT_NUMBER, String(day));
}

/** Money put in or taken out, typed in by hand. */
export function addAssetFlow(workspaceId: number, id: number, raw: Partial<AssetFlowInput>): void {
  assertAsset(workspaceId, id);
  if (raw.direction !== "in" && raw.direction !== "out") throw new ManualError("invalidAmount", "Pick a direction.");
  const amount = checkAmount(raw.amount, { orEqual: false });
  const date = checkPastDay(raw.date);
  const name = getBankCredentialMeta(workspaceId, id)?.label ?? "";
  const note = typeof raw.note === "string" ? raw.note.trim().slice(0, NOTE_MAX) || null : null;
  if (!raw.account) {
    createOutsideFlow(workspaceId, id, { signed: raw.direction === "in" ? amount : -amount, day: parseDay(date), description: name, note });
    return;
  }
  const own = { credentialId: id, accountNumber: MANUAL_ACCOUNT_NUMBER };
  const [from, to] = raw.direction === "in" ? [raw.account, own] : [own, raw.account];
  createManualTransaction(workspaceId, {
    type: "transfer",
    amount,
    date,
    credentialId: from.credentialId,
    accountNumber: from.accountNumber,
    toCredentialId: to.credentialId,
    toAccountNumber: to.accountNumber,
    categoryId: null,
    description: name,
    autoDescription: true,
    note,
  });
}

function loadPayment(workspaceId: number, id: unknown): BankRow {
  const row = getDb()
    .prepare(
      `SELECT id, credential_id, date, processed_date, charged_amount, description FROM transactions
       WHERE workspace_id = ? AND id = ? AND is_manual = 0 AND status = 'completed'`
    )
    .get(workspaceId, Number(id)) as BankRow | undefined;
  if (!row) throw new ManualError("notFound", "That transaction no longer exists.");
  return row;
}

/** "This payment went to my savings", for one row or for every one like it. Returns how many were linked. */
export function linkToAsset(workspaceId: number, raw: Partial<AssetLinkInput>): { linked: number } {
  const row = loadPayment(workspaceId, raw.transactionId);
  const target = resolveAccount(workspaceId, Number(raw.credentialId), raw.accountNumber);
  const isSavings =
    isAssetAccount(target.credentialId) ||
    getDb()
      .prepare("SELECT 1 FROM account_balances WHERE credential_id = ? AND account_number = ? AND savings = 1")
      .get(target.credentialId, target.accountNumber) != null;
  if (!isSavings) throw new ManualError("invalidAccount", "Pick a savings or investment account.");
  return { linked: linkPayment(workspaceId, row, target, raw.always === true) };
}

export function dismissAssetSuggestion(workspaceId: number, transactionId: unknown): void {
  dismissSuggestion(workspaceId, loadPayment(workspaceId, transactionId));
}
