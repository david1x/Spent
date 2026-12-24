/** Talking to a security key through the browser (WebAuthn). Everything crosses the wire as base64url. */

export interface KeyRequest {
  challenge: string;
  rpId: string;
  credentials: { id: string; transports: string[] }[];
}

export interface KeyAnswer {
  id: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

export interface NewKeyRequest {
  challenge: string;
  rpId: string;
  userId: string;
  userName: string;
  algorithms: number[];
  exclude: { id: string; transports: string[] }[];
}

export interface NewKeyAnswer {
  clientDataJSON: string;
  attestationObject: string;
  transports: string[];
}

const TIMEOUT_MS = 90_000;

/** Closing the browser's window, taking too long or using the wrong key all look the same from here. */
export class KeyPromptError extends Error {
  constructor(public reason: "cancelled" | "already_added" | "failed") {
    super(reason);
  }
}

const isIpAddress = (host: string) => /^[\d.]+$/.test(host) || host.startsWith("[");

/** Why keys can't be used on this page, or null when they can. Client only. */
export function keysBlockedBy(): "browser" | "address" | null {
  if (!window.isSecureContext || isIpAddress(window.location.hostname)) return "address";
  return typeof window.PublicKeyCredential === "function" ? null : "browser";
}

function fromBase64url(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function toBase64url(buffer: ArrayBuffer): string {
  let raw = "";
  for (const byte of new Uint8Array(buffer)) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const describe = (key: { id: string; transports: string[] }): PublicKeyCredentialDescriptor => ({
  type: "public-key",
  id: fromBase64url(key.id),
  ...(key.transports.length > 0 ? { transports: key.transports as AuthenticatorTransport[] } : {}),
});

/**
 * With one key in the list, the key may leave out which one it used (CTAP 2.0),
 * and Google Play services then fails halfway through an NFC read. A second id
 * that belongs to no key makes it always say. Android only: nothing else needs
 * it. The server never stored that id, so it can't sign anyone in.
 * https://github.com/fmeum/WearAuthn/issues/53
 */
function describeAll(keys: { id: string; transports: string[] }[]): PublicKeyCredentialDescriptor[] {
  const list = keys.map(describe);
  if (list.length !== 1 || !/Android/i.test(navigator.userAgent)) return list;
  return [...list, { ...list[0], id: crypto.getRandomValues(new Uint8Array(64)) }];
}

function promptError(err: unknown): KeyPromptError {
  const name = err instanceof Error ? err.name : "";
  if (name === "InvalidStateError") return new KeyPromptError("already_added");
  if (name === "NotAllowedError" || name === "AbortError") return new KeyPromptError("cancelled");
  return new KeyPromptError("failed");
}

/** Asks for a touch on one of the account's keys. */
export async function touchKey(request: KeyRequest, signal?: AbortSignal): Promise<KeyAnswer> {
  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.get({
      signal,
      publicKey: {
        challenge: fromBase64url(request.challenge),
        rpId: request.rpId,
        allowCredentials: describeAll(request.credentials),
        // The password came first, so the key's own PIN would be a third step.
        userVerification: "discouraged",
        timeout: TIMEOUT_MS,
      },
    })) as PublicKeyCredential | null;
  } catch (err) {
    throw promptError(err);
  }
  if (!credential) throw new KeyPromptError("cancelled");
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    id: toBase64url(credential.rawId),
    clientDataJSON: toBase64url(response.clientDataJSON),
    authenticatorData: toBase64url(response.authenticatorData),
    signature: toBase64url(response.signature),
  };
}

/** Asks the browser to add a new key. */
export async function createKey(request: NewKeyRequest): Promise<NewKeyAnswer> {
  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.create({
      publicKey: {
        challenge: fromBase64url(request.challenge),
        rp: { id: request.rpId, name: "Spent" },
        user: { id: fromBase64url(request.userId), name: request.userName, displayName: request.userName },
        pubKeyCredParams: request.algorithms.map((alg) => ({ type: "public-key", alg })),
        excludeCredentials: describeAll(request.exclude),
        authenticatorSelection: { residentKey: "discouraged", userVerification: "discouraged" },
        attestation: "none",
        timeout: TIMEOUT_MS,
      },
    })) as PublicKeyCredential | null;
  } catch (err) {
    throw promptError(err);
  }
  if (!credential) throw new KeyPromptError("cancelled");
  const response = credential.response as AuthenticatorAttestationResponse;
  return {
    clientDataJSON: toBase64url(response.clientDataJSON),
    attestationObject: toBase64url(response.attestationObject),
    transports: response.getTransports?.() ?? [],
  };
}
