/**
 * Picks a login field or button on a bank's page when the usual selector no
 * longer matches. Works on a plain description of what's on the page
 * (./resilient-page.ts collects it), so it can be tested without a browser.
 *
 * Only sign-in elements are ever looked for this way. Balances and
 * transactions are not: a wrong guess there would be a wrong number, and a
 * sync that stops is better than one that's silently off.
 */

export type ElementRole = "username" | "idNumber" | "card" | "password" | "submit" | "link";

export interface ElementTarget {
  role: ElementRole;
  /** For links and buttons on the way to the login form: what they say. */
  text?: RegExp;
}

/** One visible input or button. Never holds what an input contains. */
export interface PageElement {
  index: number;
  kind: "input" | "button";
  type: string;
  /** id, name, form control, placeholder, label and autocomplete, joined. */
  hints: string;
  /** What a button says. */
  text: string;
  /** The form it sits in, or -1. */
  form: number;
  /** Buttons: how many levels up it first shares a container with the password box. */
  distance: number;
  /** Already matched by the selector of another login field. */
  taken: boolean;
}

const FIELD_HINTS: Record<"username" | "idNumber" | "card", RegExp> = {
  username: /user|login|e-?mail|שם.{0,2}משתמש|קוד.{0,2}משתמש|מזהה.{0,2}משתמש|דוא/i,
  idNumber: /(^|[^a-z])(id|tz|zehut|national.?id|id.?num(ber)?|identity)([^a-z]|$)|tzid|aidnum|idnumber|זהות|ת\.? ?ז/i,
  card: /card|digits|כרטיס|ספרות/i,
};

const PASSWORD_HINT = /pass|pwd|סיסמ/i;
/** Boxes for a new password or a one-time code, which the saved password must never go into. */
const NOT_THE_PASSWORD = /new|confirm|repeat|otp|one-time|code|חדש|אימות|חוזר|קוד/i;
const NOT_A_LOGIN_FIELD = /search|otp|one-time|captcha|חיפוש|קוד.{0,3}(אימות|חד)/i;
const TEXT_TYPES = new Set(["text", "tel", "number", "email", ""]);

const SUBMIT_TEXT = /כניסה|התחבר|log ?in|sign ?in|המשך|אישור/i;
const SUBMIT_FIRST = /כניסה|התחבר|log ?in|sign ?in/i;
const NEVER_SUBMIT = /sms|שכח|הרשמ|חד.?פעמי|ביומטר|פנים|אצבע|ביטול|חיפוש|נגישות|register|forgot|cancel|search/i;

const only = <T>(list: T[]): T | null => (list.length === 1 ? list[0] : null);

function findPassword(elements: PageElement[]): PageElement | null {
  const boxes = elements.filter((e) => e.kind === "input" && e.type === "password" && !NOT_THE_PASSWORD.test(e.hints));
  return only(boxes) ?? only(boxes.filter((e) => PASSWORD_HINT.test(e.hints)));
}

function findField(role: "username" | "idNumber" | "card", elements: PageElement[]): PageElement | null {
  const password = findPassword(elements);
  const free = elements.filter(
    (e) =>
      e.kind === "input" &&
      TEXT_TYPES.has(e.type) &&
      !e.taken &&
      !NOT_A_LOGIN_FIELD.test(e.hints) &&
      // Next to the password box, so a page-wide field can't be mistaken for it.
      (!password || e.form === password.form)
  );
  return (
    only(free.filter((e) => FIELD_HINTS[role].test(e.hints))) ??
    // The only box left beside a password box can't be anything else.
    (password ? only(free) : null)
  );
}

function findSubmit(elements: PageElement[]): PageElement | null {
  const password = findPassword(elements);
  if (!password) return null;
  const buttons = elements.filter((e) => e.kind === "button" && !NEVER_SUBMIT.test(`${e.text} ${e.hints}`));
  const nearest = (list: PageElement[]) => [...list].sort((a, b) => a.distance - b.distance)[0] ?? null;
  const sameForm = buttons.filter((b) => password.form >= 0 && b.form === password.form);
  return (
    only(sameForm.filter((b) => b.type === "submit")) ??
    nearest(buttons.filter((b) => SUBMIT_FIRST.test(b.text) && (sameForm.length === 0 || sameForm.includes(b)))) ??
    nearest(buttons.filter((b) => SUBMIT_TEXT.test(b.text) && (sameForm.length === 0 || sameForm.includes(b))))
  );
}

function findLink(text: RegExp, elements: PageElement[]): PageElement | null {
  // The shortest match is the button itself, not a sentence that mentions it.
  return (
    elements
      .filter((e) => e.kind === "button" && text.test(e.text))
      .sort((a, b) => a.text.length - b.text.length)[0] ?? null
  );
}

export function matchElement(target: ElementTarget, elements: PageElement[]): PageElement | null {
  switch (target.role) {
    case "password":
      return findPassword(elements);
    case "submit":
      return findSubmit(elements);
    case "link":
      return target.text ? findLink(target.text, elements) : null;
    default:
      return findField(target.role, elements);
  }
}

/** Which kind of field a saved credential goes into, from its key. */
export function roleOfCredential(key: string): ElementRole | null {
  if (/pass/i.test(key)) return "password";
  if (/card/i.test(key)) return "card";
  if (/^(id|nationalID|num)$/i.test(key)) return "idNumber";
  if (/user|email/i.test(key)) return "username";
  return null;
}
