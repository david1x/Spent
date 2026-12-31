-- Browsers that asked for notifications (Web Push). The keys are the public
-- side of the device's own; only that device can read what is sent to it.
CREATE TABLE push_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- Where the browser maker accepts messages for this device.
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_sent_at TEXT
);

-- What was already announced, so nothing is announced twice.
CREATE TABLE notifications_sent (
  key TEXT PRIMARY KEY,
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
);
