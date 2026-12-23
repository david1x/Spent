import "server-only";

import type { CDPSession, Page } from "puppeteer";
import type { SyncPreview, SyncPreviewStep, SyncPreviewSummary, SyncStepCode } from "@/lib/types";

/**
 * Lets the owner watch a sync's hidden browser from inside the app, and see
 * where it stopped when it fails.
 *
 * Pictures of a bank's page are private, so they stay in memory only: never
 * on disk, never in the log. A failed sync keeps its last picture until the
 * next sync of that login or a restart; a successful one drops it soon
 * after. Viewers can't reach this (src/proxy.ts).
 */

/** A picture nobody asked for lately isn't worth taking. */
const WATCH_MS = 6_000;
const LONG_POLL_MS = 8_000;
const KEEP_AFTER_OK_MS = 60_000;
const MAX_STEPS = 60;
const FRAME = { format: "jpeg" as const, quality: 60, maxWidth: 1100, maxHeight: 900 };

interface PreviewState {
  credentialId: number;
  provider: string;
  label: string;
  status: SyncPreview["status"];
  startedAt: number;
  steps: SyncPreviewStep[];
  image: string | null;
  /** Goes up with every new picture or step. */
  version: number;
  page: Page | null;
  cast: CDPSession | null;
  casting: boolean;
  watchedAt: number;
  waiters: Set<() => void>;
  timer: NodeJS.Timeout | null;
}

declare global {
  var __spentPreviews: Map<number, PreviewState> | undefined;
}

const previews = (globalThis.__spentPreviews ??= new Map<number, PreviewState>());

function changed(p: PreviewState): void {
  p.version++;
  for (const wake of p.waiters) wake();
  p.waiters.clear();
}

export function openPreview(login: { credentialId: number; provider: string; label: string }): void {
  const old = previews.get(login.credentialId);
  if (old) {
    void stopCast(old);
    if (old.timer) clearTimeout(old.timer);
  }
  previews.set(login.credentialId, {
    ...login,
    status: "running",
    startedAt: Date.now(),
    steps: [],
    image: null,
    // Past the old one's, so a page still watching it notices the new sync.
    version: (old?.version ?? 0) + 1,
    page: null,
    cast: null,
    casting: false,
    watchedAt: old?.watchedAt ?? 0,
    waiters: old?.waiters ?? new Set(),
    timer: null,
  });
  if (old) changed(previews.get(login.credentialId)!);
}

export function addPreviewStep(credentialId: number | undefined, code: SyncStepCode, detail?: string): void {
  const p = credentialId != null ? previews.get(credentialId) : undefined;
  if (!p || p.status !== "running") return;
  const last = p.steps[p.steps.length - 1];
  if (last && last.code === code && last.detail === detail) return;
  p.steps.push({ at: Date.now(), code, detail });
  if (p.steps.length > MAX_STEPS) p.steps.shift();
  changed(p);
}

/** The browser tab to show. A retry brings a new one. */
export function showPreviewPage(credentialId: number, page: Page): void {
  const p = previews.get(credentialId);
  if (!p) return;
  void stopCast(p);
  p.page = page;
  page.once("close", () => {
    if (p.page !== page) return;
    p.page = null;
    p.cast = null;
  });
  if (Date.now() - p.watchedAt < WATCH_MS) void startCast(p);
}

/** The last thing the bank showed, taken before the browser closes. */
export async function snapshotPreview(credentialId: number, page: Page): Promise<void> {
  const p = previews.get(credentialId);
  if (!p || page.isClosed()) return;
  await stopCast(p);
  const shot = await Promise.race([
    page.screenshot({ type: "jpeg", quality: 70, encoding: "base64" }).catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), 5_000)),
  ]);
  if (typeof shot !== "string") return;
  p.image = shot;
  changed(p);
}

export function closePreview(credentialId: number, ok: boolean): void {
  const p = previews.get(credentialId);
  if (!p) return;
  addPreviewStep(credentialId, ok ? "done" : "failed");
  void stopCast(p);
  p.page = null;
  p.status = ok ? "ok" : "failed";
  changed(p);
  if (!ok) return;
  p.timer = setTimeout(() => {
    p.image = null;
    if (previews.get(credentialId) === p) previews.delete(credentialId);
  }, KEEP_AFTER_OK_MS);
  p.timer.unref();
}

/** Forgets a removed login's picture. */
export function dropPreview(credentialId: number): void {
  const p = previews.get(credentialId);
  if (p) void stopCast(p);
  previews.delete(credentialId);
}

export function listPreviews(): SyncPreviewSummary[] {
  return [...previews.values()].map((p) => ({
    credentialId: p.credentialId,
    provider: p.provider,
    label: p.label,
    status: p.status,
  }));
}

/** What's on screen now, or null for an unknown login. Waits a little for something newer than `after`. */
export async function readPreview(credentialId: number, after: number, signal: AbortSignal): Promise<SyncPreview | null> {
  const p = previews.get(credentialId);
  if (!p) return null;
  p.watchedAt = Date.now();
  if (p.page && !p.casting) void startCast(p);
  if (p.version <= after && p.status === "running") {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        p.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, LONG_POLL_MS);
      p.waiters.add(done);
      signal.addEventListener("abort", done, { once: true });
    });
  }
  const now = previews.get(credentialId) ?? p;
  now.watchedAt = Date.now();
  return {
    credentialId,
    provider: now.provider,
    label: now.label,
    status: now.status,
    startedAt: now.startedAt,
    version: now.version,
    steps: now.steps,
    image: now.image ? `data:image/jpeg;base64,${now.image}` : null,
  };
}

async function startCast(p: PreviewState): Promise<void> {
  const page = p.page;
  if (!page || p.casting) return;
  p.casting = true;
  try {
    const cast = await page.createCDPSession();
    p.cast = cast;
    cast.on("Page.screencastFrame", (frame) => {
      cast.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined);
      if (p.cast !== cast) return;
      p.image = frame.data;
      changed(p);
      // Nobody is looking any more.
      if (Date.now() - p.watchedAt > WATCH_MS + LONG_POLL_MS) void stopCast(p);
    });
    await cast.send("Page.startScreencast", FRAME);
    // A page that sits still may never send a frame, so the first one is asked for.
    if (!p.image) {
      const still = await page.screenshot({ type: "jpeg", quality: 60, encoding: "base64" }).catch(() => null);
      if (still && p.cast === cast && !p.image) {
        p.image = still;
        changed(p);
      }
    }
  } catch {
    // The tab closed meanwhile, or this browser can't. The steps still show.
    p.casting = false;
    p.cast = null;
  }
}

async function stopCast(p: PreviewState): Promise<void> {
  const cast = p.cast;
  p.cast = null;
  p.casting = false;
  if (!cast) return;
  await cast.send("Page.stopScreencast").catch(() => undefined);
  await cast.detach().catch(() => undefined);
}
