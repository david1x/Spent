/** GET /api/notifications: who gets notifications and about what. */

export const NOTIFY_EVENTS = ["billSoon", "syncFailed", "bigPurchase"] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];

export const BILL_DAY_CHOICES = [1, 2, 3, 5, 7] as const;
/** Hours of the day (Israel time) the bill notice can go out at. */
export const NOTIFY_HOURS = [7, 8, 9, 10, 12, 14, 16, 18, 20] as const;

export interface NotifyDevice {
  id: number;
  name: string;
  /** SHA-256 of its push address, hex: how a browser finds itself in the list. */
  fingerprint: string;
  /** UTC, SQLite format. */
  createdAt: string;
  lastSentAt: string | null;
}

export interface NotifySettings {
  /** What a browser subscribes with. */
  publicKey: string;
  devices: NotifyDevice[];
  discord: {
    connected: boolean;
    /** Off: Discord only hears that something happened, with no amounts and no names. */
    details: boolean;
  };
  events: Record<NotifyEvent, boolean>;
  /** Days before a card bill to say it's coming. */
  billDays: number;
  hour: number;
}

export type NotifyOptions = Partial<Pick<NotifySettings, "billDays" | "hour">> & {
  events?: Partial<Record<NotifyEvent, boolean>>;
  discordDetails?: boolean;
};

/** What went wrong, for a message in the user's language. */
export type NotifyErrorCode = "badWebhook" | "webhookGone" | "deviceGone" | "badDevice" | "refused" | "unreachable";
