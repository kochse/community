-- Board thread templates and thread tags.

-- Optional markdown template pre-filled when creating a new thread in a board.
ALTER TABLE boards ADD COLUMN template TEXT NOT NULL DEFAULT '';

-- Normalized lowercase tags on threads (e.g. "typescript", "cloudflare").
CREATE TABLE thread_tags (
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (thread_id, tag)
);
CREATE INDEX thread_tags_tag_idx ON thread_tags(tag);
