/** Client calls for the optional sign-in (see src/server/auth). */

import { touchKey, type KeyAnswer, type KeyRequest, type NewKeyAnswer, type NewKeyRequest } from "./webauthn";

export interface AuthStatus {
  enabled: boolean;
  requiredByServer: boolean;
  signedIn: boolean;
  role?: "owner" | "viewer";
  username?: string | null;
  ownerName?: string | null;
  enabledAt?: string | null;
  /** This account has an authenticator app. */
  twoFactor?: boolean;
  /** How many security keys it can sign in with. */
  securityKeys?: number;
  recoveryCodesLeft?: number;
}

export interface AuthSession {
  id: number;
  createdAt: string;
  lastSeenAt: string;
  userAgent: string | null;
  ip: string | null;
  current: boolean;
}

/** An error from the auth API; `code` picks the translated message. */
export class AuthApiError extends Error {
  constructor(
    public code: string | undefined,
    message: string
  ) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(url, {
    ...rest,
    cache: "no-store",
    headers: json !== undefined ? { "Content-Type": "application/json" } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const body = (await res.json().catch(() => null)) as ({ code?: string; message?: string } & T) | null;
  if (!res.ok) throw new AuthApiError(body?.code, body?.message ?? "Request failed");
  return body as T;
}

export const getAuthStatus = () => call<AuthStatus>("/api/auth/status");

/** The ways to finish signing in, after the password. A recovery code always works too. */
export interface SecondStep {
  app: boolean;
  key: KeyRequest | null;
  /** The account has security keys, but they were added on another address. */
  keysElsewhere: boolean;
}

/** A ticket for the second step, or `signedIn` for an account without one. */
export const startLogin = (username: string, password: string) =>
  call<{ ticket: string; step: SecondStep } | { signedIn: true }>("/api/auth/login", { method: "POST", json: { username, password } });

export const finishLogin = (ticket: string, code: string) =>
  call<{ usedRecoveryCode: boolean; recoveryCodesLeft: number }>("/api/auth/verify", {
    method: "POST",
    json: { ticket, code },
  });

export const finishLoginWithKey = (ticket: string, answer: KeyAnswer) =>
  call<{ signedIn: true }>("/api/auth/verify-key", { method: "POST", json: { ticket, answer } });

export const signOut = () => call<{ success: boolean }>("/api/auth/logout", { method: "POST", json: {} });

/** The authenticator step to show next, or `done` when the account was made without one. */
export type EnrollStart = { enrollmentId: string; secret: string; qr: string } | { done: true };

export const startEnrollment = (username: string, password: string, twoFactor: boolean) =>
  call<EnrollStart>("/api/auth/enroll", {
    method: "POST",
    json: { username, password, twoFactor },
  });

export const finishEnrollment = (enrollmentId: string, code: string) =>
  call<{ recoveryCodes: string[] }>("/api/auth/enroll/confirm", { method: "POST", json: { enrollmentId, code } });

export const listAuthSessions = () => call<{ sessions: AuthSession[] }>("/api/auth/sessions");

export const endAuthSession = (id: number) =>
  call<{ ended: number }>("/api/auth/sessions", { method: "DELETE", json: { id } });

export const endOtherAuthSessions = () =>
  call<{ ended: number }>("/api/auth/sessions", { method: "DELETE", json: { others: true } });

/** The second step again, to confirm a change: a code, or a touch on a security key. */
export type Proof = { code: string } | { key: { ticket: string; answer: KeyAnswer } };

/** Asks for a touch on a key. Null when none of the account's keys works on this address. */
export async function proveWithKey(): Promise<Proof | null> {
  const { proof } = await call<{ proof: { ticket: string; key: KeyRequest } | null }>("/api/auth/keys/challenge", {
    method: "POST",
    json: {},
  });
  return proof ? { key: { ticket: proof.ticket, answer: await touchKey(proof.key) } } : null;
}

export const newRecoveryCodes = (proof: Proof) =>
  call<{ recoveryCodes: string[] }>("/api/auth/recovery-codes", { method: "POST", json: proof });

export interface SecurityKey {
  id: number;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  /** The address it was added on, the only one it works on. */
  host: string;
  worksHere: boolean;
}

export const listSecurityKeys = () => call<{ keys: SecurityKey[] }>("/api/auth/keys");

export const startKeySetup = (password: string) =>
  call<{ setupId: string; key: NewKeyRequest }>("/api/auth/keys", { method: "POST", json: { password } });

/** Recovery codes come back with the account's first second step. */
export const finishKeySetup = (setupId: string, name: string, answer: NewKeyAnswer) =>
  call<{ recoveryCodes: string[] | null }>("/api/auth/keys/confirm", {
    method: "POST",
    json: { setupId, name, answer },
  });

export const renameSecurityKey = (id: number, name: string) =>
  call<{ success: boolean }>("/api/auth/keys", { method: "PATCH", json: { id, name } });

export const removeSecurityKey = (id: number, password: string, proof: Proof) =>
  call<{ success: boolean }>("/api/auth/keys", { method: "DELETE", json: { id, password, ...proof } });

export const startTwoFactor = (password: string) =>
  call<{ setupId: string; secret: string; qr: string }>("/api/auth/two-factor", { method: "POST", json: { password } });

export const confirmTwoFactor = (setupId: string, code: string) =>
  call<{ recoveryCodes: string[] }>("/api/auth/two-factor/confirm", { method: "POST", json: { setupId, code } });

export const removeTwoFactor = (password: string, proof: Proof) =>
  call<{ success: boolean }>("/api/auth/two-factor", { method: "DELETE", json: { password, ...proof } });

export const disableSignIn = (password: string, proof: Proof | null) =>
  call<{ success: boolean }>("/api/auth/disable", { method: "POST", json: { password, ...proof } });

export interface InviteInfo {
  ownerName: string | null;
  workspaces: string[];
  expiresAt: string;
}

export const getInvite = (token: string) => call<InviteInfo>(`/api/invites/${encodeURIComponent(token)}`);

export const startInviteEnrollment = (token: string, username: string, password: string, twoFactor: boolean) =>
  call<EnrollStart>(`/api/invites/${encodeURIComponent(token)}/enroll`, {
    method: "POST",
    json: { username, password, twoFactor },
  });

export const finishInviteEnrollment = (enrollmentId: string, code: string) =>
  call<{ recoveryCodes: string[] }>("/api/invites/confirm", { method: "POST", json: { enrollmentId, code } });

export const changePassword = (current: string, next: string) =>
  call<{ success: boolean }>("/api/auth/password", { method: "POST", json: { current, next } });

export const renameAccount = (username: string, password: string) =>
  call<{ username: string }>("/api/auth/account", { method: "POST", json: { username, password } });
