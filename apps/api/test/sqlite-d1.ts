// A D1-compatible facade over Node's built-in SQLite, with every migration applied.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { D1Like, D1StatementLike } from "../src/repo.ts";

const migrations = new URL("../migrations/", import.meta.url);

export const makeTestDb = () => {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(migrations)
    .filter((f) => f.endsWith(".sql"))
    .toSorted()) {
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
  }

  const statement = (sql: string, params: unknown[] = []): D1StatementLike & { exec(): number } => {
    const values = params.map((v) => (v === undefined ? null : v)) as SQLInputValue[];
    const prepared = () => sqlite.prepare(sql);
    return {
      bind: (...next) => statement(sql, next),
      all: async <T>() => ({ results: prepared().all(...values) as T[] }),
      first: async <T>() => (prepared().get(...values) as T | undefined) ?? null,
      run: async () => ({ meta: { changes: Number(prepared().run(...values).changes) } }),
      exec: () => Number(prepared().run(...values).changes),
    };
  };

  const d1: D1Like = {
    prepare: (sql) => statement(sql),
    batch: async (statements) => {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((s) => (s as ReturnType<typeof statement>).exec());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };

  /** Adds a user; `onboarded: false` leaves them before the welcome step. */
  const addUser = (
    id: string,
    name: string,
    email = `${id}@example.com`,
    { onboarded = true } = {},
  ) => {
    sqlite
      .prepare(
        `INSERT INTO "user" (id, name, email, emailVerified, image, createdAt, updatedAt)
         VALUES (?, ?, ?, 1, NULL, ?, ?)`,
      )
      .run(id, name, email, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
    if (onboarded) {
      sqlite
        .prepare(`INSERT INTO user_settings (user_id, onboarded_at) VALUES (?, ?)`)
        .run(id, "2026-01-01T00:00:00.000Z");
    }
    return { id, name, email, image: null };
  };

  return { d1, sqlite, addUser };
};
