-- Reports on private messages, bookmarks, and onboarding.

-- Reported private messages. Moderators see only the reported message, not the conversation.
CREATE TABLE message_reports (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  reporter_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT REFERENCES "user" ("id") ON DELETE SET NULL
);
CREATE INDEX message_reports_open_idx ON message_reports(resolved_at, created_at);

CREATE TABLE bookmarks (
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, thread_id)
);
CREATE INDEX bookmarks_user_idx ON bookmarks(user_id, created_at DESC);

-- New members confirm the house rules once. Everyone who joined before counts as onboarded.
ALTER TABLE user_settings ADD COLUMN onboarded_at TEXT;
INSERT INTO user_settings (user_id, onboarded_at)
SELECT id, '2026-01-01T00:00:00.000Z' FROM "user" WHERE true
ON CONFLICT (user_id) DO UPDATE SET onboarded_at = COALESCE(user_settings.onboarded_at, excluded.onboarded_at);
