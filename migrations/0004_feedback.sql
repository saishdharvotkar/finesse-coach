-- Coach replies as sent to Telegram, so a reaction can be traced back to the text.
CREATE TABLE bot_messages (
  chat_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, message_id)
);

-- Reactions on coach replies (👍 / 👎 etc). Negative ones become benchmark cases.
CREATE TABLE feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  user_id INTEGER,
  emoji TEXT NOT NULL,
  content TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
