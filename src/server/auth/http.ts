import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import {
  accessFor,
  AuthError,
  SESSION_COOKIE,
  SESSION_DAYS,
  type Access,
  type ClientInfo,
  type KeyAnswer,
  type Proof,
} from "./index";

/**
 * The visitor's address, for attempt limits and the sessions list. Behind a
 * reverse proxy that's the first X-Forwarded-For entry; anyone can send that
 * header, which is why the limits also have a shared ceiling.
 */
export function clientInfo(request: NextRequest): ClientInfo {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip")?.trim() || "local";
  return { ip: ip.slice(0, 64), userAgent: request.headers.get("user-agent") };
}

/** Works for a plain Request too, which is what most route handlers get. */
export function sessionToken(request: Request): string | undefined {
  if ("cookies" in request) return (request as NextRequest).cookies.get(SESSION_COOKIE)?.value;
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

/** Who sent the request (see accessFor); null when signed out. */
export function requestAccess(request: Request): Access | null {
  return accessFor(sessionToken(request));
}

/** For owner-only routes. The proxy already keeps viewers out; this is the second lock. */
export function ownerOnly(request: Request): NextResponse | null {
  const access = requestAccess(request);
  if (access?.role === "owner") return null;
  return NextResponse.json(
    { code: "read_only", message: "You have view-only access." },
    { status: 403, headers: NO_STORE }
  );
}

function isHttps(request: NextRequest): boolean {
  return (
    request.nextUrl.protocol === "https:" ||
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https"
  );
}

export function setSessionCookie(response: NextResponse, request: NextRequest, token: string): void {
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps(request),
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
}

export async function readJson(request: NextRequest): Promise<Record<string, unknown>> {
  const body = (await request.json().catch(() => null)) as unknown;
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

export const str = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * The address in the visitor's address bar, which security keys are tied to.
 * The proxy has already checked that it's this app's own.
 */
export function pageOrigin(request: NextRequest): string | null {
  const origin = request.headers.get("origin");
  if (origin) return origin;
  // A GET carries no Origin; the page that asked is in the Referer.
  try {
    return new URL(request.headers.get("referer") ?? "").origin;
  } catch {
    return null;
  }
}

export function keyAnswer(value: unknown): KeyAnswer {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    id: str(v.id),
    clientDataJSON: str(v.clientDataJSON),
    authenticatorData: str(v.authenticatorData),
    signature: str(v.signature),
  };
}

/** The second step sent along with a change: `code`, or `key: { ticket, answer }`. */
export function readProof(body: Record<string, unknown>): Proof {
  const key = body.key && typeof body.key === "object" ? (body.key as Record<string, unknown>) : null;
  return {
    code: str(body.code),
    key: key ? { ticket: str(key.ticket), answer: keyAnswer(key.answer) } : null,
  };
}

export function authErrorResponse(err: unknown, context: string): NextResponse {
  if (err instanceof AuthError) {
    const headers: Record<string, string> = {};
    if (err.retryAfterSeconds) headers["Retry-After"] = String(err.retryAfterSeconds);
    return NextResponse.json({ code: err.code, message: err.message }, { status: err.status, headers });
  }
  console.error(`[auth] ${context} failed:`, err instanceof Error ? err.message : err);
  return NextResponse.json({ message: "Something went wrong. Try again." }, { status: 500 });
}

/** Login and status replies must never be cached by a proxy in front of Spent. */
export const NO_STORE = { "Cache-Control": "no-store" };

export const signedOut = () =>
  NextResponse.json({ code: "signed_out", message: "Sign in to continue." }, { status: 401, headers: NO_STORE });
