import assert from "node:assert/strict";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { backupDatabase, type BackupStore, KEEP_BACKUPS } from "../src/backups.ts";
import { makeTestDb } from "./sqlite-d1.ts";

const memoryStore = () => {
  const files = new Map<string, Uint8Array | string>();
  const store: BackupStore = {
    put: async (key, body) => files.set(key, body),
    list: async (prefix) => [...files.keys()].filter((k) => k.startsWith(prefix)),
    delete: async (keys) => keys.forEach((k) => files.delete(k)),
  };
  return { files, store };
};

test("backs up tables as gzipped NDJSON without secrets", async () => {
  const { d1, sqlite, addUser } = makeTestDb();
  addUser("alice", "Alice");
  sqlite
    .prepare(
      `INSERT INTO account (id, accountId, providerId, userId, accessToken, refreshToken, createdAt, updatedAt)
       VALUES ('a1', 'g1', 'google', 'alice', 'SECRET', 'SECRET2', '2026-01-01', '2026-01-01')`,
    )
    .run();
  sqlite
    .prepare(
      `INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId)
       VALUES ('s1', '2030-01-01', 'TOKEN', '2026-01-01', '2026-01-01', 'alice')`,
    )
    .run();
  const { files, store } = memoryStore();
  const result = await backupDatabase(d1, store, new Date("2026-06-01T03:00:00Z"));

  const read = (key: string) =>
    gunzipSync(files.get(key) as Uint8Array)
      .toString()
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  assert.deepEqual(
    read("2026-06-01/boards.ndjson.gz").map((b) => b.slug),
    ["general", "help", "showcase"],
  );
  assert.equal(read("2026-06-01/user.ndjson.gz")[0].name, "Alice");
  const account = read("2026-06-01/account.ndjson.gz")[0];
  assert.equal(account.providerId, "google");
  assert.equal(account.accessToken, undefined);
  assert.equal(account.refreshToken, undefined);
  assert.ok(!files.has("2026-06-01/session.ndjson.gz"));
  assert.ok(![...files.keys()].some((k) => k.includes("search_fts")));
  assert.ok(result.tables.some((t) => t.table === "posts"));
  assert.ok(JSON.parse(files.get("2026-06-01/manifest.json") as string).tables.length > 10);
});

test("keeps only the newest backups", async () => {
  const { d1 } = makeTestDb();
  const { files, store } = memoryStore();
  for (let week = 0; week < KEEP_BACKUPS + 2; week++) {
    await backupDatabase(d1, store, new Date(Date.UTC(2026, 0, 1 + week * 7)));
  }
  const dates = new Set([...files.keys()].map((k) => k.split("/")[0]));
  assert.equal(dates.size, KEEP_BACKUPS);
  assert.ok(!dates.has("2026-01-01"));
});
