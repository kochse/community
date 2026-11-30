-- Link threads to the user who started them, so the thread list can show the author's picture.
ALTER TABLE threads ADD COLUMN author_id TEXT REFERENCES "user" ("id") ON DELETE SET NULL;

-- Backfill from each thread's first post.
UPDATE threads
SET author_id = (
  SELECT p.author_id FROM posts p WHERE p.thread_id = threads.id ORDER BY p.created_at LIMIT 1
)
WHERE author_id IS NULL;
