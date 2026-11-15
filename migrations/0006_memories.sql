-- Long-term memory per person: lasting facts the coach adds, updates and forgets.
CREATE TABLE memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (telegram_id),
  kind TEXT NOT NULL, -- goal, preference, health, injury, schedule, habit, equipment, people, other
  content TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX memories_user ON memories (user_id, active, updated_at);

-- Carry over the old 30-day notes as memories.
INSERT INTO memories (user_id, kind, content, created_at, updated_at)
SELECT user_id, 'other', note, created_at, created_at FROM notes;

-- One short summary per person per week (Monday start), written on Sunday evenings.
CREATE TABLE weekly_summaries (
  user_id INTEGER NOT NULL REFERENCES users (telegram_id),
  week_start TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, week_start)
);
