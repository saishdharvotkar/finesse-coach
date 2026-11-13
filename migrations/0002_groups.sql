-- Crew groups the bot has been activated in by an approved admin.
CREATE TABLE groups (
  chat_id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  owner_id INTEGER NOT NULL REFERENCES users (telegram_id),
  workouts_thread_id INTEGER,
  recap_thread_id INTEGER,
  weekly_target INTEGER NOT NULL DEFAULT 3,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
