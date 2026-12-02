import assert from "node:assert/strict";
import { test } from "node:test";
import * as Effect from "effect/Effect";
import { openApiSpec } from "../src/api.ts";
import { backupDatabase, type BackupStore } from "../src/backups.ts";
import { makeRepo } from "../src/repo.ts";
import { restoreSql } from "../src/restore.ts";
import { announcement, makeAlerter, postToWebhook } from "../src/webhooks.ts";
import { makeTestDb } from "./sqlite-d1.ts";
import { gunzipSync } from "node:zlib";

const capture = () => {
  const sent: { url: string; body: { content: string; text: string } }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(init.body as string) });
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  return { sent, fetchImpl };
};

test("webhooks post Discord- and Slack-compatible JSON", async () => {
  const { sent, fetchImpl } = capture();
  assert.equal(await postToWebhook("https://hooks.example/x", "hello", fetchImpl), true);
  assert.deepEqual(sent[0]!.body, { content: "hello", text: "hello" });
});

test("announcements keep user text from pinging channels", () => {
  const text = announcement({
    title: "Help @everyone <script>",
    board: "help",
    author: "Ada",
    tags: ["deploy"],
    url: "https://c.example/t/1",
  });
  assert.equal(
    text,
    "New thread in #help by Ada: **Help @​everyone script** #deploy\nhttps://c.example/t/1",
  );
});

test("alerts are throttled per key", async () => {
  const { sent, fetchImpl } = capture();
  let clock = 0;
  const alert = makeAlerter("https://hooks.example/a", {
    windowMs: 1000,
    now: () => clock,
    fetchImpl,
  });
  const original = console.error;
  console.error = () => {};
  try {
    assert.equal(await alert("api 500", "boom"), true);
    assert.equal(await alert("api 500", "boom again"), false);
    assert.equal(await alert("cron backup", "other"), true);
    clock = 2000;
    assert.equal(await alert("api 500", "later"), true);
    assert.equal(await makeAlerter(null)("x", "y"), false);
  } finally {
    console.error = original;
  }
  assert.equal(sent.length, 3);
  assert.match(sent[0]!.body.text, /api 500/);
});

test("a backup restores into a fresh database", async () => {
  const source = makeTestDb();
  const alice = source.addUser("alice", "Alice");
  const bob = source.addUser("bob", "Bob");
  const repo = makeRepo(source.d1, { adminEmails: new Set() });
  const thread = await Effect.runPromise(
    repo.createThread(alice, "help", { title: "It's quoted", body: "find me", tags: ["x"] }),
  );
  await Effect.runPromise(repo.createPost(bob, thread.id, "a reply"));
  await Effect.runPromise(repo.startConversation(alice, "bob", "dm"));

  const files = new Map<string, Uint8Array | string>();
  const store: BackupStore = {
    put: async (k, v) => files.set(k, v),
    list: async (p) => [...files.keys()].filter((k) => k.startsWith(p)),
    delete: async (ks) => ks.forEach((k) => files.delete(k)),
  };
  await backupDatabase(source.d1, store, new Date("2026-06-01T00:00:00Z"));
  const tables = new Map<string, Record<string, unknown>[]>();
  for (const [key, body] of files) {
    if (!key.endsWith(".ndjson.gz")) continue;
    const text = gunzipSync(body as Uint8Array).toString();
    tables.set(
      key.split("/")[1]!.replace(".ndjson.gz", ""),
      text
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    );
  }

  const target = makeTestDb();
  target.sqlite.exec(restoreSql(tables));
  const restored = makeRepo(target.d1, { adminEmails: new Set() });
  const view = await Effect.runPromise(restored.getThread(thread.id, null));
  assert.equal(view.thread.title, "It's quoted");
  assert.deepEqual(view.thread.tags, ["x"]);
  assert.deepEqual(
    view.posts.map((p) => p.body),
    ["find me", "a reply"],
  );
  assert.equal(
    (await Effect.runPromise(restored.search("find"))).length,
    1,
    "search index rebuilt",
  );
  assert.equal((await Effect.runPromise(restored.listConversations(bob)))[0]!.lastMessage, "dm");
});

test("the OpenAPI description covers the API", () => {
  const spec = openApiSpec();
  assert.equal(spec.openapi, "3.1.0");
  assert.equal(spec.info.title, "Community API");
  for (const path of ["/api/boards", "/api/threads/{id}", "/api/conversations", "/api/bookmarks"]) {
    assert.ok(path in spec.paths, path);
  }
});
