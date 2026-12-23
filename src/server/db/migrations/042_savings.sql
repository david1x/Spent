-- Savings and investments. Such an account is a manual account with a
-- purpose: money moved into it is a transfer, never spending, and what it
-- holds isn't money to spend.
ALTER TABLE manual_accounts ADD COLUMN purpose TEXT NOT NULL DEFAULT 'spending'
  CHECK(purpose IN ('spending', 'savings', 'investment'));
-- What kind of savings or investment ('deposit', 'pension'...); see src/lib/assets-types.ts.
ALTER TABLE manual_accounts ADD COLUMN asset_type TEXT;
-- What had been put in by the opening day. NULL: the same as the opening
-- balance, so gains count from that day.
ALTER TABLE manual_accounts ADD COLUMN opening_put_in REAL;
-- When the opening balance was typed (UTC). A deposit dated the same day
-- moves the balance only when it was added after that. NULL for wallets.
ALTER TABLE manual_accounts ADD COLUMN opening_set_at TEXT;

-- What an account was worth on a day: typed in by the user, or reported by
-- the bank for a savings account it syncs. In the account's own currency.
CREATE TABLE asset_values (
  credential_id INTEGER NOT NULL REFERENCES bank_credentials(id) ON DELETE CASCADE,
  -- 'manual' for an account kept by hand, like its transactions.
  account_number TEXT NOT NULL,
  -- Local calendar day, YYYY-MM-DD.
  day TEXT NOT NULL,
  value REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (credential_id, account_number, day)
);

CREATE TABLE asset_goals (
  credential_id INTEGER NOT NULL REFERENCES bank_credentials(id) ON DELETE CASCADE,
  account_number TEXT NOT NULL,
  target REAL NOT NULL,
  -- Local calendar day to reach it by. NULL: no date.
  target_day TEXT,
  PRIMARY KEY (credential_id, account_number)
);

-- "Every payment to this merchant goes to that account." Without an account
-- it means "this isn't savings", so it isn't suggested again.
CREATE TABLE asset_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  merchant_key TEXT NOT NULL,
  -- 'out': money leaving the bank for the account. 'in': coming back.
  direction TEXT NOT NULL CHECK(direction IN ('out', 'in')),
  credential_id INTEGER REFERENCES bank_credentials(id) ON DELETE CASCADE,
  account_number TEXT,
  UNIQUE (workspace_id, merchant_key, direction)
);
