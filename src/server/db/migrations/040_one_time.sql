-- An expense the user called one-time (a broken fridge, a wedding). It still
-- counts in what was spent, but not in what's usual: averages, forecasts and
-- the insights built on them leave it out.
ALTER TABLE transactions ADD COLUMN one_time INTEGER NOT NULL DEFAULT 0;
