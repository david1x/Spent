-- What a category is called in each language. `categories.name` stays the
-- stable name the AI, the rules and the built-in translations go by; a label
-- only changes what's on screen. by_user = 0 is an automatic translation,
-- which never replaces one the user wrote.
CREATE TABLE category_labels (
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  locale TEXT NOT NULL,
  label TEXT NOT NULL,
  by_user INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (category_id, locale)
);
