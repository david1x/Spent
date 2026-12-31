import "server-only";

import crypto from "crypto";
import net from "net";

/**
 * Web Push without a library: the message is encrypted for one device
 * (RFC 8291, aes128gcm of RFC 8188) and signed with this server's own key
 * (VAPID, RFC 8292). The browser maker's server in the middle passes it on
 * and can't read it.
 */

const CURVE = "prime256v1";
const RECORD_SIZE = 4096;
/** One record: its size less the header, the padding mark and the cipher's tag. */
const MAX_PAYLOAD = 3993;
const TIMEOUT_MS = 15_000;

export interface PushTarget {
  endpoint: string;
  /** base64url, as the browser gives them. */
  p256dh: string;
  auth: string;
}

export interface VapidKeys {
  /** The uncompressed point, base64url: what the browser subscribes with. */
  publicKey: string;
  privateJwk: crypto.JsonWebKey;
}

export function createVapidKeys(): VapidKeys {
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: CURVE });
  const jwk = privateKey.export({ format: "jwk" });
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x ?? "", "base64url"),
    Buffer.from(jwk.y ?? "", "base64url"),
  ]);
  return { publicKey: point.toString("base64url"), privateJwk: jwk };
}

/** A subscription as a browser sends it, or null when it can't be one. */
export function parseSubscription(value: unknown): PushTarget | null {
  const v = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const endpoint = v?.endpoint;
  const p256dh = v?.keys?.p256dh;
  const auth = v?.keys?.auth;
  if (typeof endpoint !== "string" || typeof p256dh !== "string" || typeof auth !== "string") return null;
  if (endpoint.length > 2000 || !isPublicAddress(endpoint)) return null;
  const target = { endpoint, p256dh, auth };
  if (Buffer.from(auth, "base64url").length !== 16) return null;
  try {
    encryptFor(target, Buffer.from("check"));
  } catch {
    return null;
  }
  return target;
}

/** The server calls this address later, so it must not lead into the home network. */
function isPublicAddress(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    const host = url.hostname.replace(/\.$/, "");
    return (
      url.protocol === "https:" &&
      url.port === "" &&
      url.username === "" &&
      host.includes(".") &&
      !host.startsWith("[") &&
      net.isIP(host) === 0 &&
      !/\.(local|localhost|internal|lan|home|test)$/.test(host)
    );
  } catch {
    return false;
  }
}

const hkdf = (ikm: Buffer, salt: Buffer, info: Buffer, length: number) =>
  Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, length));

/** The encrypted body. `fixed` replaces the random parts, to compare with the example in the RFC. */
export function encryptFor(
  target: Pick<PushTarget, "p256dh" | "auth">,
  payload: Buffer,
  fixed?: { privateKey: Buffer; salt: Buffer }
): Buffer {
  if (payload.length > MAX_PAYLOAD) throw new Error("The notification is too long");
  const theirs = Buffer.from(target.p256dh, "base64url");
  const ecdh = crypto.createECDH(CURVE);
  if (fixed) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const ours = ecdh.getPublicKey();
  const salt = fixed?.salt ?? crypto.randomBytes(16);

  const shared = ecdh.computeSecret(theirs);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]);
  const ikm = hkdf(shared, Buffer.from(target.auth, "base64url"), info, 32);
  const key = hkdf(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(ours.length, 20);
  const cipher = crypto.createCipheriv("aes-128-gcm", key, nonce);
  // 2 marks the last record.
  const body = Buffer.concat([cipher.update(payload), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([header, ours, body]);
}

function authorization(endpoint: string, keys: VapidKeys): string {
  const part = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const claims = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    // Who to contact about misuse. It goes to the browser maker, so it says nothing about the user.
    sub: process.env.SPENT_PUSH_CONTACT || "https://example.com",
  };
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part(claims)}`;
  const signature = crypto.sign("sha256", Buffer.from(unsigned), {
    key: crypto.createPrivateKey({ key: keys.privateJwk, format: "jwk" }),
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${unsigned}.${signature.toString("base64url")}, k=${keys.publicKey}`;
}

/** gone: the browser dropped the subscription, so there's no one to send to any more. */
export type PushResult = "sent" | "gone" | "refused" | "unreachable";

export async function sendPush(target: PushTarget, keys: VapidKeys, payload: string, ttlSeconds: number): Promise<PushResult> {
  let status: number;
  try {
    const res = await fetch(target.endpoint, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        Authorization: authorization(target.endpoint, keys),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(ttlSeconds),
        Urgency: "normal",
      },
      body: new Uint8Array(encryptFor(target, Buffer.from(payload))),
    });
    status = res.status;
  } catch {
    return "unreachable";
  }
  if (status >= 200 && status < 300) return "sent";
  if (status === 404 || status === 410) return "gone";
  console.error(`[notify] push service answered ${status}`);
  return status >= 500 || status === 429 ? "unreachable" : "refused";
}
