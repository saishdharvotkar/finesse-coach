-- Who is in which crew group (workout posts go to every group a user is in).
CREATE TABLE group_members (
  chat_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, user_id)
);
INSERT OR IGNORE INTO group_members (chat_id, user_id) SELECT chat_id, owner_id FROM groups;

-- Each Intervals.icu activity is announced once.
CREATE TABLE posted_activities (
  user_id INTEGER NOT NULL,
  activity_id TEXT NOT NULL,
  posted_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, activity_id)
);
