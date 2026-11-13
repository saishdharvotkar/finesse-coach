-- Users are keyed by Telegram user id.
CREATE TABLE users (
  telegram_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  chat_id INTEGER,
  intervals_athlete_id TEXT,
  intervals_api_key TEXT,
  morning_brief INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Free-text context the coach reads every turn: profile, labs, plan, coach_rules.
CREATE TABLE documents (
  user_id INTEGER NOT NULL REFERENCES users (telegram_id),
  kind TEXT NOT NULL,
  content TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, kind)
);

CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (telegram_id),
  role TEXT NOT NULL CHECK (role IN ('user', 'model')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX messages_user ON messages (user_id, id);

CREATE TABLE meals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (telegram_id),
  local_date TEXT NOT NULL,
  description TEXT NOT NULL,
  kcal REAL,
  sat_fat_g REAL,
  fibre_g REAL,
  protein_g REAL,
  verdict TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX meals_user_date ON meals (user_id, local_date);

CREATE TABLE weigh_ins (
  user_id INTEGER NOT NULL REFERENCES users (telegram_id),
  local_date TEXT NOT NULL,
  kg REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, local_date)
);

-- Durable facts the coach picked up in chat ("new shoes", "cold is gone").
CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (telegram_id),
  local_date TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX notes_user ON notes (user_id, local_date);

-- Telegram can redeliver an update; remember which ones we handled.
CREATE TABLE processed_updates (
  update_id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
