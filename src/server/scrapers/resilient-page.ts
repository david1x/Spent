import "server-only";

import type { ElementHandle, Frame, Page } from "puppeteer";
import { matchElement, roleOfCredential, type ElementTarget, type PageElement } from "./element-match";

/**
 * Banks redesign their login pages, and a scraper that knows a field only by
 * one id stops working until someone updates it. This wraps the page's
 * lookups for sign-in elements: the usual selector is always tried first,
 * and when it isn't there, the field is looked for by its type, label and
 * text, in the page, its frames and inside web components.
 */

/** How long the usual selector gets on its own before looking elsewhere. */
const GRACE_MS = 8_000;
/** How long to keep looking when a click or typing finds nothing. */
const FIND_MS = 6_000;
/** A password box this long without a button beside it is signed in to with Enter. */
const NO_BUTTON_MS = 4_000;
const POLL_MS = 750;
const DEFAULT_WAIT_MS = 30_000;
const TAG = "data-spent-el";
const MAX_ELEMENTS = 250;

/** Buttons and links the library clicks on the way to the login form, by its own selector. */
const KNOWN_LINKS: Record<string, ElementTarget> = {
  // Cal
  "#ccLoginDesktopBtn": { role: "link", text: /כניסה לחשבון|כניסה|התחבר/ },
  "#regular-login": { role: "link", text: /שם משתמש|סיסמה קבועה|כניסה רגילה|עם סיסמה/ },
  "regular-login": { role: "password" },
  // Max
  ".personal-area > a.go-to-personal-area": { role: "link", text: /אזור האישי|כניסה/ },
  "#login-password-link": { role: "link", text: /עם סיסמה|סיסמה/ },
  "#login-password.tab-pane.active app-user-login-form": { role: "password" },
  // Isracard
  "#flip": { role: "link", text: /סיסמה קבועה|עם סיסמה/ },
};

export type FoundBy = { role: ElementTarget["role"]; where: "page" | "frame" };

/** Thrown when a sign-in element is nowhere on the page, whatever it's called. */
export class LoginElementMissingError extends Error {
  constructor(role: ElementTarget["role"]) {
    super(`Couldn't find the ${ROLE_NAMES[role]} on the bank's page.`);
    this.name = "LoginElementMissingError";
  }
}

const ROLE_NAMES: Record<ElementTarget["role"], string> = {
  username: "username box",
  idNumber: "ID number box",
  card: "card digits box",
  password: "password box",
  submit: "sign-in button",
  link: "link to the login form",
};

interface Hit {
  frame: Frame;
  selector: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** "login.bank.co.il" and "www.bank.co.il" are the same bank; an ad frame isn't. */
function siteOf(url: string): string | null {
  try {
    const { hostname, protocol } = new URL(url);
    if (protocol !== "https:" && !["localhost", "127.0.0.1"].includes(hostname)) return null;
    const parts = hostname.split(".");
    const secondLevel = parts.length > 2 && /^(co|org|gov|net|ac)$/.test(parts[parts.length - 2]);
    return parts.slice(secondLevel ? -3 : -2).join(".");
  } catch {
    return null;
  }
}

export class LoginFinder {
  private targets = new Map<string, ElementTarget>(Object.entries(KNOWN_LINKS));
  /** Selectors already found elsewhere, so typing goes where the first lookup did. */
  private found = new Map<string, Hit>();
  private patched = new WeakSet<Frame>();
  private originals = new WeakMap<Frame, Pick<Frame, "$eval" | "type" | "waitForSelector" | "focus">>();

  constructor(private onFound: (by: FoundBy) => void) {}

  /** Learns which selector is which field from the scraper's own login description. */
  learn(
    login: { fields: { selector: string; value: string }[]; submitButtonSelector: unknown },
    credentials: Record<string, string>
  ): void {
    const keys = Object.keys(credentials);
    const used = new Set<string>();
    for (const field of login.fields) {
      // Two credentials can hold the same text (a user code that's also the ID), so each is used once.
      const key = keys.find((k) => !used.has(k) && credentials[k] === field.value);
      if (!key) continue;
      used.add(key);
      const role = roleOfCredential(key);
      if (role) this.targets.set(field.selector, { role });
    }
    if (typeof login.submitButtonSelector === "string") {
      this.targets.set(login.submitButtonSelector, { role: "submit" });
    }
  }

  attach(page: Page): void {
    for (const frame of page.frames()) this.patch(frame);
    page.on("frameattached", (frame) => this.patch(frame));
  }

  private patch(frame: Frame): void {
    if (this.patched.has(frame)) return;
    this.patched.add(frame);
    const original = {
      $eval: frame.$eval.bind(frame),
      type: frame.type.bind(frame),
      waitForSelector: frame.waitForSelector.bind(frame),
      focus: frame.focus.bind(frame),
    } as Pick<Frame, "$eval" | "type" | "waitForSelector" | "focus">;
    this.originals.set(frame, original);

    // Same signatures as Puppeteer's, whose generics can't be restated here.
    frame.$eval = (async (selector: string, fn: never, ...args: never[]) => {
      const hit = await this.resolve(frame, selector);
      if (hit === "enter") return undefined;
      return this.originals.get(hit.frame)!.$eval(hit.selector, fn, ...args);
    }) as unknown as Frame["$eval"];
    frame.type = async (selector, text, options) => {
      const hit = await this.resolve(frame, selector);
      if (hit !== "enter") await this.originals.get(hit.frame)!.type(hit.selector, text, options);
    };
    frame.focus = async (selector) => {
      const hit = await this.resolve(frame, selector);
      if (hit !== "enter") await this.originals.get(hit.frame)!.focus(hit.selector);
    };
    frame.waitForSelector = ((selector: string, options?: Parameters<Frame["waitForSelector"]>[1]) => {
      const target = this.targets.get(selector);
      return target && !options?.hidden
        ? this.waitFor(frame, selector, target, options ?? {})
        : original.waitForSelector(selector, options);
    }) as Frame["waitForSelector"];
  }

  /** Where to act for a selector: itself, a stand-in, or "enter" when the sign-in button was replaced by a key press. */
  private async resolve(frame: Frame, selector: string): Promise<Hit | "enter"> {
    const direct = { frame, selector };
    const target = this.targets.get(selector);
    if (!target || (await frame.$(selector))) return direct;
    const known = this.found.get(selector);
    if (known && (await known.frame.$(known.selector).catch(() => null))) return known;
    const until = Date.now() + FIND_MS;
    for (;;) {
      const hit = await this.search(frame, selector, target);
      if (hit) return hit;
      if (await frame.$(selector).catch(() => null)) return direct;
      if (Date.now() >= until) break;
      await sleep(POLL_MS);
    }
    if (target.role === "submit" && (await this.pressEnter(frame))) return "enter";
    throw new LoginElementMissingError(target.role);
  }

  private async waitFor(
    frame: Frame,
    selector: string,
    target: ElementTarget,
    options: NonNullable<Parameters<Frame["waitForSelector"]>[1]>
  ): Promise<ElementHandle<Element> | null> {
    const total = options.timeout || DEFAULT_WAIT_MS;
    const stop = new AbortController();
    const usual = this.originals
      .get(frame)!
      .waitForSelector(selector, { ...options, signal: options.signal ?? stop.signal });
    const elsewhere = (async () => {
      const until = Date.now() + total;
      await sleep(Math.min(GRACE_MS, total * 0.5));
      const enterFrom = Date.now() + NO_BUTTON_MS;
      while (!stop.signal.aborted && Date.now() < until) {
        const hit = await this.search(frame, selector, target).catch(() => null);
        const handle = hit ? await hit.frame.$(hit.selector).catch(() => null) : null;
        if (handle) return handle;
        // The scraper waits for the button first. The password box stands in
        // for it here, and resolve() presses Enter when it's time to click.
        if (target.role === "submit" && Date.now() > enterFrom) {
          const password = await this.search(frame, "password", { role: "password" }, true).catch(() => null);
          const box = password ? await password.frame.$(password.selector).catch(() => null) : null;
          if (box) return box;
        }
        await sleep(POLL_MS);
      }
      throw new LoginElementMissingError(target.role);
    })();
    // Whichever loses is stopped; its own error is nobody's business.
    usual.catch(() => undefined);
    elsewhere.catch(() => undefined);
    try {
      return await Promise.any([usual, elsewhere]);
    } catch (err) {
      const errors = err instanceof AggregateError ? err.errors : [err];
      throw errors.find((e) => e instanceof LoginElementMissingError) ?? errors[0];
    } finally {
      stop.abort();
    }
  }

  /** Looks for the element by what it is: the asked frame first, then the bank's other frames. */
  private async search(asked: Frame, selector: string, target: ElementTarget, quiet = false): Promise<Hit | null> {
    const page = asked.page();
    const site = siteOf(asked.url()) ?? siteOf(page.url());
    if (!site) return null;
    const others = page.frames().filter((f) => f !== asked && !f.detached && siteOf(f.url()) === site);
    const taken = [...this.targets].filter(([s, t]) => s !== selector && t.role !== "link" && t.role !== "submit").map(([s]) => s);
    for (const [s, h] of this.found) if (s !== selector) taken.push(h.selector.replace("pierce/", ""));
    for (const frame of [asked, ...others]) {
      const elements = await collect(frame, taken).catch(() => []);
      const match = matchElement(target, elements);
      if (!match) continue;
      const hit = { frame, selector: `pierce/[${TAG}="${match.index}"]` };
      this.patch(frame);
      if (quiet) return hit;
      if (!this.found.has(selector)) {
        console.log(`[scraper] ${selector} isn't on the page; using ${describe(match)} for the ${ROLE_NAMES[target.role]}`);
        this.onFound({ role: target.role, where: frame === asked ? "page" : "frame" });
      }
      this.found.set(selector, hit);
      return hit;
    }
    return null;
  }

  private async pressEnter(frame: Frame): Promise<boolean> {
    const page = frame.page();
    // The last one learned is this bank's own; the ones before are KNOWN_LINKS.
    const password = [...this.targets].reverse().find(([, t]) => t.role === "password")?.[0];
    const at = password ? await this.resolve(frame, password).catch(() => null) : null;
    if (!at || at === "enter") return false;
    await this.originals.get(at.frame)!.focus(at.selector);
    await page.keyboard.press("Enter");
    console.log("[scraper] no sign-in button on the page; pressed Enter in the password box");
    return true;
  }
}

/** For the log: enough to update the scraper by, with digits masked. */
const describe = (e: PageElement) =>
  `${e.kind}[${e.type}] "${(e.text || e.hints).replace(/\d/g, "#").replace(/\s+/g, " ").trim().slice(0, 60)}"`;

/**
 * Every visible input and button in a frame, web components included, each
 * tagged so it can be found again. Input values are never read.
 */
async function collect(frame: Frame, taken: string[]): Promise<PageElement[]> {
  return frame.evaluate(
    // Runs in the page. No named inner functions: some bundlers wrap those in
    // a helper the page doesn't have.
    (tag: string, max: number, takenSelectors: string[]) => {
      const roots: (Document | ShadowRoot)[] = [document];
      const found: HTMLElement[] = [];
      const takenEls = new Set<Element>();
      while (roots.length > 0) {
        const root = roots.pop()!;
        for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
          if (el.shadowRoot) roots.push(el.shadowRoot);
          if (el.matches('input, button, a, [role="button"], [role="tab"], [role="link"]')) found.push(el);
        }
        for (const s of takenSelectors) {
          try {
            const el = root.querySelector(s);
            if (el) takenEls.add(el);
          } catch {
            // Not a plain CSS selector.
          }
        }
      }
      const visible = found.filter((el) => {
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return r.width > 1 && r.height > 1 && style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
      });
      const forms = Array.from(new Set(visible.map((el) => el.closest("form"))));
      const password = visible.find((el) => el.tagName === "INPUT" && (el as HTMLInputElement).type === "password");
      return visible.slice(0, max).map((el, index) => {
        el.setAttribute(tag, String(index));
        const input = el as HTMLInputElement;
        const isInput = el.tagName === "INPUT" && !["submit", "button", "image"].includes(input.type);
        let distance = 99;
        if (!isInput && password) {
          distance = 0;
          for (let node = password.parentElement; node && !node.contains(el); node = node.parentElement) distance++;
        }
        const label = isInput
          ? [
              ...Array.from(input.labels ?? []).map((l) => l.innerText),
              ...(input.getAttribute("aria-labelledby") ?? "")
                .split(/\s+/)
                .filter(Boolean)
                .map((id) => document.getElementById(id)?.innerText ?? ""),
            ].join(" ")
          : "";
        const form = el.closest("form");
        return {
          index,
          kind: isInput ? ("input" as const) : ("button" as const),
          type: isInput ? input.type : (el.getAttribute("type") ?? (el.tagName === "BUTTON" && form ? "submit" : "")),
          hints: [
            el.id,
            el.getAttribute("name"),
            el.getAttribute("formcontrolname"),
            el.getAttribute("autocomplete"),
            el.getAttribute("placeholder"),
            el.getAttribute("aria-label"),
            label,
          ]
            .filter(Boolean)
            .join(" ")
            .slice(0, 300),
          text: isInput
            ? ""
            : (el.innerText || el.getAttribute("value") || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 80),
          form: form ? forms.indexOf(form) : -1,
          distance,
          taken: takenEls.has(el),
        };
      });
    },
    TAG,
    MAX_ELEMENTS,
    taken
  );
}
