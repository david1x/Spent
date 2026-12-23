import "server-only";

import crypto from "crypto";
import { isIP } from "net";

/**
 * The part of WebAuthn that Spent needs: checking what a security key sends
 * back when it's added and when it's used. Attestation (proof of the key's
 * maker) isn't asked for, so any FIDO2 key works.
 *
 * https://www.w3.org/TR/webauthn-3/#sctn-rp-operations
 */

export class WebAuthnError extends Error {}

/** COSE algorithm numbers, in the order Spent prefers them. */
export const ALGORITHMS = [-7, -8, -257] as const;

const FLAG_USER_PRESENT = 0x01;
const FLAG_ATTESTED = 0x40;

// ---------------------------------------------------------------------------
// Where the page is open.

/**
 * The host a key belongs to, or null where browsers don't allow keys: plain
 * http (other than localhost) and bare IP addresses, 127.0.0.1 included.
 */
export function rpIdFor(origin: string | null | undefined): string | null {
  if (!origin) return null;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  const host = url.hostname;
  if (!host || isIP(host.replace(/^\[|\]$/g, ""))) return null;
  const local = host === "localhost" || host.endsWith(".localhost");
  return url.protocol === "https:" || (local && url.protocol === "http:") ? host : null;
}

// ---------------------------------------------------------------------------
// CBOR, just the types that show up in an attestation object.

type CborValue = number | string | boolean | null | Buffer | CborValue[] | Map<CborValue, CborValue>;

const MAX_DEPTH = 8;

/** Reads one value at `at`; returns it with the position after it. */
function readCbor(data: Buffer, at: number, depth = 0): [value: CborValue, next: number] {
  if (depth > MAX_DEPTH || at >= data.length) throw new WebAuthnError("Bad CBOR");
  const head = data[at++];
  const major = head >> 5;
  const info = head & 0x1f;

  if (major === 7) {
    if (info === 20 || info === 21) return [info === 21, at];
    if (info === 22 || info === 23) return [null, at];
    throw new WebAuthnError("Unsupported CBOR value");
  }

  let size = info;
  if (info >= 24) {
    const width = { 24: 1, 25: 2, 26: 4 }[info];
    if (!width || at + width > data.length) throw new WebAuthnError("Unsupported CBOR length");
    size = data.readUIntBE(at, width);
    at += width;
  }

  switch (major) {
    case 0:
      return [size, at];
    case 1:
      return [-1 - size, at];
    case 2:
    case 3: {
      if (at + size > data.length) throw new WebAuthnError("Bad CBOR");
      const bytes = data.subarray(at, at + size);
      return [major === 2 ? bytes : bytes.toString("utf8"), at + size];
    }
    case 4: {
      const list: CborValue[] = [];
      for (let i = 0; i < size; i++) {
        const [item, next] = readCbor(data, at, depth + 1);
        list.push(item);
        at = next;
      }
      return [list, at];
    }
    case 5: {
      const map = new Map<CborValue, CborValue>();
      for (let i = 0; i < size; i++) {
        const [key, afterKey] = readCbor(data, at, depth + 1);
        const [value, next] = readCbor(data, afterKey, depth + 1);
        map.set(key, value);
        at = next;
      }
      return [map, at];
    }
    default:
      throw new WebAuthnError("Unsupported CBOR type");
  }
}

// ---------------------------------------------------------------------------
// Public keys (COSE to JWK, which Node reads).

const b64url = (value: CborValue | undefined): string => {
  if (!Buffer.isBuffer(value)) throw new WebAuthnError("Bad public key");
  return value.toString("base64url");
};

function coseToJwk(cose: CborValue): { jwk: crypto.JsonWebKey; algorithm: number } {
  if (!(cose instanceof Map)) throw new WebAuthnError("Bad public key");
  const algorithm = cose.get(3);
  let jwk: crypto.JsonWebKey;
  if (algorithm === -7 && cose.get(1) === 2 && cose.get(-1) === 1) {
    jwk = { kty: "EC", crv: "P-256", x: b64url(cose.get(-2)), y: b64url(cose.get(-3)) };
  } else if (algorithm === -8 && cose.get(1) === 1 && cose.get(-1) === 6) {
    jwk = { kty: "OKP", crv: "Ed25519", x: b64url(cose.get(-2)) };
  } else if (algorithm === -257 && cose.get(1) === 3) {
    jwk = { kty: "RSA", n: b64url(cose.get(-1)), e: b64url(cose.get(-2)) };
  } else {
    throw new WebAuthnError("Unsupported key type");
  }
  try {
    crypto.createPublicKey({ key: jwk, format: "jwk" });
  } catch {
    throw new WebAuthnError("Bad public key");
  }
  return { jwk, algorithm };
}

// ---------------------------------------------------------------------------
// What the browser and the key signed.

function checkClientData(raw: Buffer, type: string, challenge: string, origin: string): void {
  let data: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
  try {
    data = JSON.parse(raw.toString("utf8")) as typeof data;
  } catch {
    throw new WebAuthnError("Bad client data");
  }
  if (!data || data.type !== type) throw new WebAuthnError("Wrong operation");
  const given = Buffer.from(typeof data.challenge === "string" ? data.challenge : "");
  const expected = Buffer.from(challenge);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    throw new WebAuthnError("Wrong challenge");
  }
  if (data.origin !== origin || data.crossOrigin === true) throw new WebAuthnError("Wrong origin");
}

function readAuthenticatorData(data: Buffer, rpId: string): { flags: number; signCount: number } {
  if (data.length < 37) throw new WebAuthnError("Bad authenticator data");
  const rpHash = crypto.createHash("sha256").update(rpId).digest();
  if (!crypto.timingSafeEqual(data.subarray(0, 32), rpHash)) throw new WebAuthnError("Wrong host");
  const flags = data[32];
  if (!(flags & FLAG_USER_PRESENT)) throw new WebAuthnError("The key wasn't touched");
  return { flags, signCount: data.readUInt32BE(33) };
}

export interface Expected {
  challenge: string;
  origin: string;
  rpId: string;
}

export interface NewKey {
  credentialId: string;
  publicKey: crypto.JsonWebKey;
  algorithm: number;
  signCount: number;
}

/** Checks a `navigator.credentials.create()` answer and returns the key in it. */
export function verifyNewKey(
  answer: { clientDataJSON: string; attestationObject: string },
  expected: Expected
): NewKey {
  checkClientData(Buffer.from(answer.clientDataJSON, "base64url"), "webauthn.create", expected.challenge, expected.origin);
  const [attestation] = readCbor(Buffer.from(answer.attestationObject, "base64url"), 0);
  const authData = attestation instanceof Map ? attestation.get("authData") : null;
  if (!Buffer.isBuffer(authData)) throw new WebAuthnError("Bad attestation");
  const { flags, signCount } = readAuthenticatorData(authData, expected.rpId);
  // After the fixed part: 16 bytes of model id, the credential id's length, the id, the public key.
  if (!(flags & FLAG_ATTESTED) || authData.length < 55) throw new WebAuthnError("No key in the answer");
  const idLength = authData.readUInt16BE(53);
  const idEnd = 55 + idLength;
  if (idLength < 1 || idLength > 1023 || idEnd > authData.length) throw new WebAuthnError("Bad credential id");
  const [cose] = readCbor(authData, idEnd);
  const { jwk, algorithm } = coseToJwk(cose);
  return { credentialId: authData.subarray(55, idEnd).toString("base64url"), publicKey: jwk, algorithm, signCount };
}

/** Checks a `navigator.credentials.get()` answer against a stored key; returns its new counter. */
export function verifyKeyUse(
  answer: { clientDataJSON: string; authenticatorData: string; signature: string },
  key: { publicKey: crypto.JsonWebKey; algorithm: number; signCount: number },
  expected: Expected
): number {
  const clientData = Buffer.from(answer.clientDataJSON, "base64url");
  const authData = Buffer.from(answer.authenticatorData, "base64url");
  checkClientData(clientData, "webauthn.get", expected.challenge, expected.origin);
  const { signCount } = readAuthenticatorData(authData, expected.rpId);
  const signed = Buffer.concat([authData, crypto.createHash("sha256").update(clientData).digest()]);
  const publicKey = crypto.createPublicKey({ key: key.publicKey, format: "jwk" });
  // Ed25519 hashes by itself; the other two sign a SHA-256.
  const hash = key.algorithm === -8 ? null : "sha256";
  if (!crypto.verify(hash, signed, publicKey, Buffer.from(answer.signature, "base64url"))) {
    throw new WebAuthnError("Wrong signature");
  }
  // A counter that doesn't move forward means a copy of the key is in use.
  // Keys that don't count always send 0.
  if ((signCount > 0 || key.signCount > 0) && signCount <= key.signCount) {
    throw new WebAuthnError("The key's counter went backwards");
  }
  return signCount;
}
