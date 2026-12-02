/**
 * Weekly database backups to R2: one gzipped NDJSON file per table under `<date>/`, plus a
 * manifest. Sessions, verification codes and OAuth tokens are left out; the search index is
 * rebuilt from posts (see migration 0005). Restore notes: README, "Backups".
 */
import type { D1Like } from "./repo.ts";

export interface BackupStore {
  put(key: string, body: Uint8Array | string): Promise<unknown>;
  list(prefix: string): Promise<string[]>;
  delete(keys: string[]): Promise<unknown>;
}

const SKIP = new Set(["session", "verification", "sqlite_sequence", "d1_migrations"]);
const SKIP_PREFIXES = ["search_fts", "_cf_", "__alchemy", "sqlite_"];
/** Columns never written to a backup. */
const REDACT: Record<string, string[]> = {
  account: ["accessToken", "refreshToken", "idToken", "password"],
};
export const KEEP_BACKUPS = 8;
const PAGE = 500;

const gzip = async (text: string) => {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

export async function backupDatabase(db: D1Like, store: BackupStore, now = new Date()) {
  const date = now.toISOString().slice(0, 10);
  const { results: tables } = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
    .all<{ name: string }>();
  const manifest: { table: string; rows: number }[] = [];
  for (const { name } of tables) {
    if (SKIP.has(name) || SKIP_PREFIXES.some((p) => name.startsWith(p))) continue;
    const lines: string[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const { results } = await db
        .prepare(`SELECT * FROM "${name.replaceAll('"', '""')}" LIMIT ? OFFSET ?`)
        .bind(PAGE, offset)
        .all<Record<string, unknown>>();
      for (const row of results) {
        for (const column of REDACT[name] ?? []) delete row[column];
        lines.push(JSON.stringify(row));
      }
      if (results.length < PAGE) break;
    }
    await store.put(`${date}/${name}.ndjson.gz`, await gzip(lines.join("\n")));
    manifest.push({ table: name, rows: lines.length });
  }
  await store.put(
    `${date}/manifest.json`,
    JSON.stringify({ createdAt: now.toISOString(), tables: manifest }, null, 2),
  );

  // Keep the newest few backups.
  const dates = [...new Set((await store.list("")).map((key) => key.split("/")[0]!))].toSorted();
  const expired = dates.slice(0, Math.max(0, dates.length - KEEP_BACKUPS));
  for (const old of expired) await store.delete(await store.list(`${old}/`));
  return { date, tables: manifest };
}
