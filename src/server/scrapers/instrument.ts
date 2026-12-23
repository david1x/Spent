import "server-only";

import type { Page } from "puppeteer";
import type { LoginOptions } from "israeli-bank-scrapers/lib/scrapers/base-scraper-with-browser";
import { addPreviewStep, showPreviewPage, snapshotPreview } from "../sync/preview";
import type { SyncStepCode } from "@/lib/types";
import { LoginFinder } from "./resilient-page";

/** The parts of the library's browser scraper this hooks into (protected there). */
interface BrowserScraper {
  page?: Page;
  initialize(): Promise<void>;
  getLoginOptions(credentials: unknown): LoginOptions;
  terminate(success: boolean): Promise<void>;
  onProgress(listener: (companyId: string, payload: { type: string }) => void): void;
}

const STEPS: Partial<Record<string, SyncStepCode>> = {
  INITIALIZING: "browser",
  LOGGING_IN: "signIn",
  LOGIN_SUCCESS: "signedIn",
  LOGIN_FAILED: "signInFailed",
  CHANGE_PASSWORD: "changePassword",
};

/** Host and path only, digits masked: enough to see where the bank went, no session or account numbers. */
function placeOf(url: string): string | null {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? `${u.hostname}${u.pathname}`.replace(/\d/g, "#").replace(/\/$/, "").slice(0, 90) : null;
  } catch {
    return null;
  }
}

/**
 * Gives any of the library's browser scrapers two things: sign-in fields
 * that are looked for in more than one place (./resilient-page.ts), and a
 * live view for the app (../sync/preview.ts).
 */
export function instrument(target: unknown, credentials: Record<string, string>, credentialId: number | undefined): void {
  const scraper = target as BrowserScraper;
  // The one API-only bank has no page.
  if (typeof scraper.getLoginOptions !== "function") return;
  const finder = new LoginFinder((by) => addPreviewStep(credentialId, by.where === "frame" ? "foundInFrame" : "foundElsewhere", by.role));

  const initialize = scraper.initialize.bind(scraper);
  scraper.initialize = async () => {
    await initialize();
    const page = scraper.page;
    if (!page) return;
    finder.attach(page);
    page.on("framenavigated", (frame) => {
      const place = frame === page.mainFrame() ? placeOf(frame.url()) : null;
      if (place) addPreviewStep(credentialId, "page", place);
    });
    if (credentialId != null) showPreviewPage(credentialId, page);
  };

  const getLoginOptions = scraper.getLoginOptions.bind(scraper);
  scraper.getLoginOptions = (given) => {
    const options = getLoginOptions(given);
    finder.learn(options, credentials);
    return options;
  };

  const terminate = scraper.terminate.bind(scraper);
  scraper.terminate = async (success) => {
    if (!success && credentialId != null && scraper.page) await snapshotPreview(credentialId, scraper.page);
    await terminate(success);
  };

  scraper.onProgress((_company, { type }) => {
    const code = STEPS[type];
    if (code) addPreviewStep(credentialId, code);
    if (type === "LOGIN_SUCCESS") addPreviewStep(credentialId, "reading");
  });
}
