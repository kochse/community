-- Unique handles, moderation log, edit history, tags, polls, private messages.

-- @handles: unique (case-insensitive), assigned from the name on first use, changeable.
CREATE TABLE user_handles (
  user_id TEXT PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  handle TEXT NOT NULL UNIQUE COLLATE NOCASE
);

-- What moderators and admins did. Actor name is kept so the log survives account deletion.
CREATE TABLE mod_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES "user" ("id") ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX mod_log_created_idx ON mod_log(created_at DESC);

-- Earlier versions of edited posts.
CREATE TABLE post_revisions (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  editor_id TEXT REFERENCES "user" ("id") ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX post_revisions_post_idx ON post_revisions(post_id, created_at);

CREATE TABLE thread_tags (
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (thread_id, tag)
);
CREATE INDEX thread_tags_tag_idx ON thread_tags(tag);

-- One optional poll per thread.
CREATE TABLE polls (
  thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  multiple INTEGER NOT NULL DEFAULT 0,
  closed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE poll_options (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES polls(thread_id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE INDEX poll_options_thread_idx ON poll_options(thread_id, position);
CREATE TABLE poll_votes (
  option_id TEXT NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES polls(thread_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (option_id, user_id)
);
CREATE INDEX poll_votes_thread_user_idx ON poll_votes(thread_id, user_id);

-- Private 1:1 conversations. `pair_key` is the two user ids, sorted, joined by a space.
CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  pair_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_message_at TEXT NOT NULL
);
CREATE TABLE conversation_members (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  last_read_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX conversation_members_user_idx ON conversation_members(user_id);
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  author_id TEXT REFERENCES "user" ("id") ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX messages_conversation_idx ON messages(conversation_id, created_at DESC);

-- Blocking someone stops their private messages to you.
CREATE TABLE user_blocks (
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, blocked_id)
);
