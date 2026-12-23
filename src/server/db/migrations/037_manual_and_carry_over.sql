-- Accounts the user keeps by hand (a cash wallet, an account Spent can't
-- sync). Each one is a bank_credentials row with provider 'manual' and no
-- secrets, so filters, labels and totals treat it like any other account.
-- Its balance is the opening balance plus every transaction since that day.
CREATE TABLE manual_accounts (
  credential_id INTEGER PRIMARY KEY REFERENCES bank_credentials(id) ON DELETE CASCADE,
  opening_balance REAL NOT NULL DEFAULT 0,
  -- Local calendar day, YYYY-MM-DD. Earlier transactions don't move the balance.
  opening_date TEXT NOT NULL,
  is_cash INTEGER NOT NULL DEFAULT 1,
  -- Cash withdrawals at the user's banks arrive here as transfers.
  takes_withdrawals INTEGER NOT NULL DEFAULT 0
);

-- Typed in by the user rather than reported by a bank.
ALTER TABLE transactions ADD COLUMN is_manual INTEGER NOT NULL DEFAULT 0;
-- The other half of a transfer between two of the user's accounts. The half
-- that holds this goes when the one it points at does.
ALTER TABLE transactions ADD COLUMN transfer_of INTEGER REFERENCES transactions(id) ON DELETE CASCADE;
-- The user said this withdrawal did not go to a wallet, so it stays spending.
ALTER TABLE transactions ADD COLUMN wallet_declined INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_transactions_transfer_of ON transactions(transfer_of) WHERE transfer_of IS NOT NULL;
CREATE INDEX idx_transactions_manual ON transactions(workspace_id) WHERE is_manual = 1;

-- "These are two different purchases": pairs not to suggest merging again.
CREATE TABLE manual_match_dismissals (
  manual_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  bank_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  PRIMARY KEY (manual_id, bank_id)
);

-- One transaction shared between categories. Amounts are positive and read as
-- shares of the transaction, so a corrected charge keeps the same split.
CREATE TABLE transaction_splits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  amount REAL NOT NULL CHECK(amount > 0)
);
CREATE INDEX idx_transaction_splits_transaction ON transaction_splits(transaction_id);

-- Category carry over: what a budget had left (or overspent) moves to the
-- next period, counting from this day (the start of a period). NULL is off.
ALTER TABLE budgets ADD COLUMN rollover_from TEXT;

-- What a category's budget was and since when, so carrying over uses the
-- amount each past month really had.
CREATE TABLE budget_history (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL,
  monthly_amount REAL NOT NULL,
  PRIMARY KEY (workspace_id, category_id, effective_from)
);
INSERT INTO budget_history (workspace_id, category_id, effective_from, monthly_amount)
  SELECT workspace_id, category_id, '1970-01-01', monthly_amount FROM budgets;

-- A balance the user typed in for an account whose bank doesn't report one.
-- The next balance a sync or an import brings replaces it.
ALTER TABLE account_balances ADD COLUMN by_user INTEGER NOT NULL DEFAULT 0;
