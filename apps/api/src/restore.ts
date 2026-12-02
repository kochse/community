/**
 * Turns a backup (see backups.ts) back into SQL for `wrangler d1 execute --file`. Run it against
 * a database with all migrations applied; see scripts/restore.ts and the README.
 */

/** Parents before children, so foreign keys hold row by row. Other tables follow. */
const ORDER = [
  "user",
  "account",
  "boards",
  "threads",
  "posts",
  "polls",
  "poll_options",
  "conversations",
  "messages",
];

const literal = (value: unknown): string => {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  return `'${String(value).replaceAll("'", "''")}'`;
};
const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;

export function restoreSql(tables: ReadonlyMap<string, readonly Record<string, unknown>[]>) {
  const names = [...tables.keys()];
  const ordered = [
    ...ORDER.filter((t) => tables.has(t)),
    ...names.filter((t) => !ORDER.includes(t)).toSorted(),
  ];
  const lines = ["PRAGMA defer_foreign_keys = on;"];
  for (const table of ordered) {
    for (const row of tables.get(table)!) {
      const columns = Object.keys(row);
      if (!columns.length) continue;
      lines.push(
        `INSERT OR REPLACE INTO ${ident(table)} (${columns.map(ident).join(", ")}) VALUES (${columns
          .map((c) => literal(row[c]))
          .join(", ")});`,
      );
    }
  }
  // The search index isn't backed up; rebuild it from the posts.
  lines.push(
    "DELETE FROM search_fts;",
    `INSERT INTO search_fts (post_id, title, body)
SELECT p.id,
  CASE WHEN p.id = (SELECT f.id FROM posts f WHERE f.thread_id = p.thread_id ORDER BY f.created_at, f.id LIMIT 1)
    THEN t.title ELSE '' END,
  p.body
FROM posts p JOIN threads t ON t.id = p.thread_id;`,
  );
  return lines.join("\n") + "\n";
}
