-- Subscriptions, board order, bans, upload tracking, email digests, web push.

-- Thread subscriptions: subscribers get a "reply" notification for every new post.
CREATE TABLE thread_subscriptions (
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, thread_id)
);
CREATE INDEX thread_subscriptions_thread_idx ON thread_subscriptions(thread_id);

-- Everyone who has posted in a thread is subscribed to it (this is how it works from now on).
INSERT OR IGNORE INTO thread_subscriptions (user_id, thread_id, created_at)
SELECT DISTINCT p.author_id, p.thread_id, MIN(p.created_at)
FROM posts p
WHERE p.author_id IS NOT NULL
GROUP BY p.author_id, p.thread_id;

-- Boards are listed by position, then name.
ALTER TABLE boards ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
UPDATE boards SET position = (SELECT COUNT(*) FROM boards b2 WHERE b2.name < boards.name);

-- Banned users can read but not write. `until` NULL means permanent.
CREATE TABLE bans (
  user_id TEXT PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  reason TEXT NOT NULL,
  until TEXT,
  created_by TEXT REFERENCES "user" ("id") ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

-- Images uploaded for posts, so unused ones can be cleaned up.
CREATE TABLE uploads (
  key TEXT PRIMARY KEY,
  user_id TEXT REFERENCES "user" ("id") ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX uploads_created_idx ON uploads(created_at);

-- Per-user settings.
CREATE TABLE user_settings (
  user_id TEXT PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  email_digest INTEGER NOT NULL DEFAULT 0,
  last_digest_at TEXT
);

-- Browser push subscriptions (Web Push).
CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions(user_id);
