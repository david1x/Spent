-- What someone chose to look at (which accounts, which numbers), so every
-- device they open shows the same. viewer_id 0 is the owner; people the owner
-- shared with each keep their own.
CREATE TABLE view_choices (
  viewer_id INTEGER NOT NULL DEFAULT 0,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (viewer_id, key)
);
