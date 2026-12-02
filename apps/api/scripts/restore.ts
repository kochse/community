// Builds restore SQL from a downloaded backup folder:
//   node apps/api/scripts/restore.ts <backup-folder> > restore.sql
//   pnpm exec wrangler d1 execute <database> --remote --file restore.sql
// The folder holds one day's files from the Backups bucket (<table>.ndjson.gz, manifest.json).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { restoreSql } from "../src/restore.ts";

const folder = process.argv[2];
if (!folder) {
  console.error("Usage: node apps/api/scripts/restore.ts <backup-folder> > restore.sql");
  process.exit(1);
}
const tables = new Map<string, Record<string, unknown>[]>();
for (const file of readdirSync(folder).filter((f) => f.endsWith(".ndjson.gz"))) {
  const text = gunzipSync(readFileSync(join(folder, file))).toString("utf8");
  tables.set(
    file.replace(/\.ndjson\.gz$/, ""),
    text
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>),
  );
}
process.stdout.write(restoreSql(tables));
console.error(
  `${tables.size} tables, ${[...tables.values()].reduce((n, r) => n + r.length, 0)} rows`,
);
