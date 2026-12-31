import "server-only";

import { getDb } from "../index";
import type { AppSettings } from "@/lib/types";
import { billingBase, periodStartDay } from "@/lib/period";
import { BANK_PROVIDERS } from "@/lib/types";

// Global settings live in the `settings` table and apply to every workspace.
// Currently: ai_provider, ai_ollama_url, ai_ollama_model, plus the encrypted
// Claude API key triple (ai_api_key_encrypted/iv/auth_tag).
export function getGlobalSetting(key: string): string | null {
  const row = getDb()
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setGlobalSetting(key: string, value: string): void {
  getDb()
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(key, value);
}

export function deleteGlobalSetting(key: string): void {
  getDb().prepare("DELETE FROM settings WHERE key = ?").run(key);
}

// Per-workspace settings live in `workspace_settings`.
// Currently: months_to_sync, payday_day, scraper_show_browser.
export function getWorkspaceSetting(
  workspaceId: number,
  key: string
): string | null {
  const row = getDb()
    .prepare(
      "SELECT value FROM workspace_settings WHERE workspace_id = ? AND key = ?"
    )
    .get(workspaceId, key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setWorkspaceSetting(
  workspaceId: number,
  key: string,
  value: string
): void {
  getDb()
    .prepare(
      `INSERT INTO workspace_settings (workspace_id, key, value, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(workspace_id, key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`
    )
    .run(workspaceId, key, value);
}

// Back-compat aliases so existing call sites that store the Claude API key
// (settings.ts in src/server/ai/providers/claude.ts) keep working unchanged.
export const getSetting = getGlobalSetting;
export const setSetting = setGlobalSetting;

const AUTO_SYNC_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function getAppSettings(workspaceId: number): AppSettings {
  const targetRaw = getWorkspaceSetting(workspaceId, "monthly_target");
  const target = targetRaw != null ? Number(targetRaw) : NaN;
  const storedTime = getGlobalSetting("auto_sync_time");
  const storedLang = getGlobalSetting("language");
  return {
    monthsToSync: Number(getWorkspaceSetting(workspaceId, "months_to_sync") ?? "3"),
    aiProvider: (getGlobalSetting("ai_provider") ?? "none") as AppSettings["aiProvider"],
    ollamaUrl: getGlobalSetting("ai_ollama_url") ?? "http://localhost:11434",
    ollamaModel: getGlobalSetting("ai_ollama_model") ?? "llama3.2:3b",
    showBrowser: getWorkspaceSetting(workspaceId, "scraper_show_browser") === "true",
    paydayDay: Number(getWorkspaceSetting(workspaceId, "payday_day") ?? "1"),
    budgetPeriod: getBudgetPeriod(workspaceId),
    billingDay: getBillingDay(workspaceId),
    monthlyTarget: Number.isFinite(target) && target > 0 ? target : null,
    // On unless turned off: it's what "left" means to most people.
    carryOver: getWorkspaceSetting(workspaceId, "carry_over") !== "false",
    autoSyncEnabled: getGlobalSetting("auto_sync_enabled") === "true",
    autoSyncTime:
      storedTime && AUTO_SYNC_TIME_RE.test(storedTime) ? storedTime : "06:00",
    language: storedLang === "he" ? "he" : "en",
  };
}

export function updateAppSettings(
  workspaceId: number,
  settings: Partial<AppSettings>
): AppSettings {
  const db = getDb();
  const update = db.transaction(() => {
    if (settings.monthsToSync !== undefined) {
      setWorkspaceSetting(workspaceId, "months_to_sync", String(settings.monthsToSync));
    }
    if (settings.aiProvider !== undefined) {
      setGlobalSetting("ai_provider", settings.aiProvider);
    }
    if (settings.ollamaUrl !== undefined) {
      setGlobalSetting("ai_ollama_url", settings.ollamaUrl);
    }
    if (settings.ollamaModel !== undefined) {
      setGlobalSetting("ai_ollama_model", settings.ollamaModel);
    }
    if (settings.showBrowser !== undefined) {
      setWorkspaceSetting(
        workspaceId,
        "scraper_show_browser",
        settings.showBrowser ? "true" : "false"
      );
    }
    if (settings.paydayDay !== undefined) {
      const clamped = Math.max(1, Math.min(28, Math.round(settings.paydayDay)));
      setWorkspaceSetting(workspaceId, "payday_day", String(clamped));
    }
    if (settings.budgetPeriod !== undefined) {
      const mode = settings.budgetPeriod;
      if (mode === "billing" && settings.billingDay == null) {
        const day = getBillingDay(workspaceId);
        if (day === null) throw new Error("No card bills yet, so pick the billing day");
        setWorkspaceSetting(workspaceId, "billing_day", String(day));
      }
      setWorkspaceSetting(
        workspaceId,
        "budget_period",
        mode === "payday" || mode === "billing" ? mode : "calendar"
      );
    }
    if (settings.billingDay != null) {
      const day = Math.max(1, Math.min(31, Math.round(settings.billingDay)));
      if (!Number.isFinite(day)) throw new Error("billingDay must be a day of the month");
      setWorkspaceSetting(workspaceId, "billing_day", String(day));
    }
    if (settings.carryOver !== undefined) {
      setWorkspaceSetting(workspaceId, "carry_over", settings.carryOver ? "true" : "false");
    }
    if (settings.monthlyTarget !== undefined) {
      const t = settings.monthlyTarget;
      if (t == null || !Number.isFinite(t) || t <= 0) {
        getDb()
          .prepare(
            "DELETE FROM workspace_settings WHERE workspace_id = ? AND key = ?"
          )
          .run(workspaceId, "monthly_target");
      } else {
        setWorkspaceSetting(workspaceId, "monthly_target", String(Math.round(t)));
      }
    }
    if (settings.autoSyncEnabled !== undefined) {
      setGlobalSetting(
        "auto_sync_enabled",
        settings.autoSyncEnabled ? "true" : "false"
      );
    }
    if (settings.autoSyncTime !== undefined) {
      if (!AUTO_SYNC_TIME_RE.test(settings.autoSyncTime)) {
        throw new Error("autoSyncTime must be HH:MM 24-hour");
      }
      setGlobalSetting("auto_sync_time", settings.autoSyncTime);
    }
    if (settings.language !== undefined) {
      if (settings.language !== "en" && settings.language !== "he") {
        throw new Error("language must be 'en' or 'he'");
      }
      setGlobalSetting("language", settings.language);
    }
  });
  update();
  return getAppSettings(workspaceId);
}

function getBudgetPeriod(workspaceId: number): AppSettings["budgetPeriod"] {
  const mode = getWorkspaceSetting(workspaceId, "budget_period");
  return mode === "payday" || mode === "billing" ? mode : "calendar";
}

/**
 * Day of month the workspace's budget periods start on: 1 for calendar
 * months, the payday when budgets run payday to payday, or the day after the
 * card bill.
 */
export function getPeriodStartDay(workspaceId: number): number {
  return periodStartDay(
    getBudgetPeriod(workspaceId),
    Number(getWorkspaceSetting(workspaceId, "payday_day") ?? "1"),
    Number(getWorkspaceSetting(workspaceId, "billing_day") ?? "1")
  );
}

/** Set when months close on the card bill: the billing base every total counts by (see `billingBase`). */
export function getBillingBase(workspaceId: number): number | null {
  if (getBudgetPeriod(workspaceId) !== "billing") return null;
  return billingBase(Number(getWorkspaceSetting(workspaceId, "billing_day") ?? "1"));
}

const CARD_PROVIDER_IDS = BANK_PROVIDERS.filter((b) => b.kind === "card").map((b) => `'${b.id}'`).join(", ");

/**
 * The day the main card is charged: what the user picked, else the day most
 * of the past year's card money left on. Purchases charged on the day they're made
 * (debit cards) say nothing about it.
 */
export function getBillingDay(workspaceId: number): number | null {
  const picked = Number(getWorkspaceSetting(workspaceId, "billing_day") ?? "");
  if (picked >= 1 && picked <= 31) return picked;
  const row = getDb()
    .prepare(
      `SELECT CAST(strftime('%d', processed_date, 'localtime') AS INTEGER) AS day
       FROM transactions
       WHERE workspace_id = ? AND provider IN (${CARD_PROVIDER_IDS}) AND status = 'completed'
         AND date(processed_date, 'localtime') > date(date, 'localtime')
         AND date(processed_date, 'localtime') >= date('now', 'localtime', '-1 year')
       GROUP BY day
       ORDER BY SUM(-charged_amount) DESC, day
       LIMIT 1`
    )
    .get(workspaceId) as { day: number } | undefined;
  return row?.day ?? null;
}
