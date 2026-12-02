import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as Effect from "effect/Effect";
import { makeRepo } from "../src/repo.ts";
import { makeTestDb } from "./sqlite-d1.ts";

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
const failure = async <A, E>(effect: Effect.Effect<A, E>) =>
  String(Reflect.get(Object(await Effect.runPromise(Effect.flip(effect))), "_tag"));

describe("moving and merging threads", () => {
  test("moderators can move a thread to another board; members cannot", async () => {
    const db = makeTestDb();
    let tick = 0;
    const repo = makeRepo(db.d1, {
      adminEmails: new Set(["admin@example.com"]),
      now: () => new Date(Date.UTC(2026, 5, 1) + tick++ * 1000).toISOString(),
    });
    const admin = db.addUser("admin", "Ada Admin", "admin@example.com");
    const alice = db.addUser("alice", "Alice");

    const thread = await run(
      repo.createThread(alice, "general", { title: "Wrong board question", body: "Need help!" }),
    );
    assert.equal(await failure(repo.moveThread(alice, thread.id, "help")), "Forbidden");

    const moved = await run(repo.moveThread(admin, thread.id, "help"));
    const helpBoard = await run(repo.getBoard("help", admin));
    assert.equal(moved.boardId, helpBoard.board.id);
    assert.equal(helpBoard.threads.length, 1);
    assert.equal(helpBoard.threads[0]!.id, thread.id);

    const log = await run(repo.listModLog(admin));
    assert.equal(log[0]!.action, "thread.move");
    assert.match(log[0]!.summary, /Wrong board question → Help/);
  });

  test("moderators can merge two threads, preserving posts, tags, bookmarks, subscriptions and notifications", async () => {
    const db = makeTestDb();
    let tick = 0;
    const repo = makeRepo(db.d1, {
      adminEmails: new Set(["admin@example.com"]),
      now: () => new Date(Date.UTC(2026, 5, 1) + tick++ * 1000).toISOString(),
    });
    const admin = db.addUser("admin", "Ada Admin", "admin@example.com");
    const alice = db.addUser("alice", "Alice");
    const bob = db.addUser("bob", "Bob");

    const target = await run(
      repo.createThread(alice, "help", {
        title: "Main Cloudflare topic",
        body: "First post in target.",
        tags: ["cloudflare"],
      }),
    );
    const source = await run(
      repo.createThread(bob, "general", {
        title: "Duplicate Cloudflare topic",
        body: "First post in source.",
        tags: ["deploy", "cloudflare"],
      }),
    );
    await run(repo.createPost(alice, source.id, "Reply in source mentioning @Bob."));
    await run(repo.setBookmark(bob, source.id, true));

    // Members cannot merge; cannot merge into self.
    assert.equal(await failure(repo.mergeThread(alice, source.id, target.id)), "Forbidden");
    assert.equal(await failure(repo.mergeThread(admin, target.id, target.id)), "BadRequest");

    const merged = await run(repo.mergeThread(admin, source.id, target.id));
    assert.equal(merged.id, target.id);
    assert.equal(merged.postCount, 3);
    assert.deepEqual(merged.tags, ["cloudflare", "deploy"]);

    // Source thread no longer exists.
    assert.equal(await failure(repo.findThread(source.id)), "NotFound");

    // All 3 posts now live in target in chronological order.
    const full = await run(repo.getThread(target.id, bob));
    assert.equal(full.posts.length, 3);
    assert.equal(full.posts[0]!.body, "First post in target.");
    assert.equal(full.posts[1]!.body, "First post in source.");
    assert.equal(full.posts[2]!.body, "Reply in source mentioning @Bob.");

    // Bob's bookmark and subscription carried over to target.
    assert.equal(full.thread.subscribed, true);
    const bookmarks = await run(repo.listBookmarks(bob));
    assert.deepEqual(
      bookmarks.map((b) => b.id),
      [target.id],
    );

    // Mod log recorded the merge.
    const log = await run(repo.listModLog(admin));
    assert.equal(log[0]!.action, "thread.merge");
    assert.match(log[0]!.summary, /Duplicate Cloudflare topic → Main Cloudflare topic/);
  });
});
