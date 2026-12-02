-- Editing, moderation, reactions, solved threads, read state, notifications, reports, search.

-- Editing and moderation.
ALTER TABLE posts ADD COLUMN edited_at TEXT;
ALTER TABLE threads ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE threads ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE threads ADD COLUMN solved_post_id TEXT REFERENCES posts(id) ON DELETE SET NULL;

-- Unpinned threads are paginated by (last_post_at, id).
CREATE INDEX threads_board_page_idx ON threads(board_id, pinned, last_post_at DESC, id DESC);
CREATE INDEX threads_author_idx ON threads(author_id, created_at DESC);
CREATE INDEX posts_author_idx ON posts(author_id, created_at DESC);

-- Moderators. Admins come from the ADMIN_EMAILS setting, so they need no row here.
CREATE TABLE user_roles (
  user_id TEXT PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('moderator'))
);

CREATE TABLE reactions (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (post_id, user_id, emoji)
);

-- When each user last saw each thread (the thread's last_post_at at that time).
CREATE TABLE thread_reads (
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  last_read_at TEXT NOT NULL,
  PRIMARY KEY (user_id, thread_id)
);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('mention', 'reply')),
  actor_id TEXT REFERENCES "user" ("id") ON DELETE SET NULL,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  post_id TEXT REFERENCES posts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  reporter_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT REFERENCES "user" ("id") ON DELETE SET NULL
);
CREATE INDEX reports_open_idx ON reports(resolved_at, created_at);

-- Full-text search over posts. The thread title is indexed on each thread's first post.
-- Kept in sync by the API (no triggers), keyed by post id.
CREATE VIRTUAL TABLE search_fts USING fts5(
  post_id UNINDEXED,
  title,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);

INSERT INTO search_fts (post_id, title, body)
SELECT
  p.id,
  CASE
    WHEN p.id = (SELECT f.id FROM posts f WHERE f.thread_id = p.thread_id ORDER BY f.created_at, f.id LIMIT 1)
    THEN t.title
    ELSE ''
  END,
  p.body
FROM posts p
JOIN threads t ON t.id = p.thread_id;
