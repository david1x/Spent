import "server-only";

import crypto from "crypto";

/**
 * Time-based one-time codes (RFC 6238), the 6-digit codes authenticator apps
 * show: HMAC-SHA1 over 30-second steps, secrets in base32.
 */

const STEP_SECONDS = 30;
const DIGITS = 6;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.replace(/[\s=-]/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32.indexOf(ch);
    if (idx < 0) throw new Error("Invalid base32");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

function codeAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac("sha1", secret).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

export function currentStep(now = Date.now()): number {
  return Math.floor(now / 1000 / STEP_SECONDS);
}

/**
 * The step a code belongs to, allowing one step of clock drift either way,
 * or null. Steps at or before `notAfterStep` are refused, so a code can't be
 * used twice.
 */
export function matchTotp(secretBase32: string, code: string, notAfterStep = -1): number | null {
  const digits = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(digits)) return null;
  const secret = base32Decode(secretBase32);
  const now = currentStep();
  for (const step of [now, now - 1, now + 1]) {
    if (step <= notAfterStep) continue;
    const expected = codeAt(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(digits))) return step;
  }
  return null;
}

/** How far off a clock may be for whyRefused() to notice: 30 minutes. */
const CLOCK_SEARCH_STEPS = 60;
/** A code up to this old was more likely typed slowly than made by a wrong clock: 2 minutes. */
const SLOW_TYPING_STEPS = 4;

/**
 * Why matchTotp() refused a code: it was already used, or it belongs to
 * another time, so the server's clock and the phone's don't agree. Only for
 * the message; the code is refused all the same.
 *
 * `future` also looks at codes that aren't valid yet. Never at sign-in: that
 * would tell someone guessing that their code is about to work.
 */
export function whyRefused(
  secretBase32: string,
  code: string,
  { notAfterStep = -1, future = false }: { notAfterStep?: number; future?: boolean }
): "used" | "clock" | null {
  const digits = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(digits)) return null;
  const secret = base32Decode(secretBase32);
  const now = currentStep();
  for (let away = 0; away <= CLOCK_SEARCH_STEPS; away++) {
    if (codeAt(secret, now - away) === digits) {
      if (now - away <= notAfterStep) return "used";
      return away > SLOW_TYPING_STEPS ? "clock" : null;
    }
    // A phone running a little ahead uses the next step's code.
    const used = now + away <= notAfterStep;
    if ((used || future) && codeAt(secret, now + away) === digits) return used ? "used" : "clock";
  }
  return null;
}

/** The link an authenticator app reads from the QR code. */
export function otpauthUri(secretBase32: string, account: string): string {
  const issuer = "Spent";
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
