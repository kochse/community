-- Link posts to the user who wrote them, so posts can show the author's profile picture.
ALTER TABLE posts ADD COLUMN author_id TEXT REFERENCES "user" ("id") ON DELETE SET NULL;

-- Backfill existing posts where the author name matches exactly one user.
UPDATE posts
SET author_id = (SELECT u.id FROM "user" u WHERE u.name = posts.author)
WHERE author_id IS NULL
  AND (SELECT COUNT(*) FROM "user" u WHERE u.name = posts.author) = 1;
