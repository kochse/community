CREATE TABLE boards (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_post_at TEXT NOT NULL,
  post_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX threads_board_idx ON threads(board_id, last_post_at DESC);

CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX posts_thread_idx ON posts(thread_id, created_at);

INSERT INTO boards (id, slug, name, description, created_at) VALUES
  ('b-general', 'general', 'General', 'Anything and everything.', '2026-01-01T00:00:00.000Z'),
  ('b-help', 'help', 'Help', 'Ask questions, get answers.', '2026-01-01T00:00:00.000Z'),
  ('b-showcase', 'showcase', 'Showcase', 'Show off what you built.', '2026-01-01T00:00:00.000Z');
