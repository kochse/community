import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import * as Effect from "effect/Effect";
import {
  type Actor,
  extractMentions,
  makeRepo,
  POSTS_PER_PAGE,
  type Repo,
  THREADS_PER_PAGE,
  toFtsQuery,
} from "../src/repo.ts";
import { makeTestDb } from "./sqlite-d1.ts";

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
/** Runs an effect that must fail and returns the error's tag. */
const failure = async <A, E>(effect: Effect.Effect<A, E>) =>
  String(Reflect.get(Object(await Effect.runPromise(Effect.flip(effect))), "_tag"));

let repo: Repo;
let db: ReturnType<typeof makeTestDb>;
let admin: Actor;
let alice: Actor;
let bob: Actor;

beforeEach(() => {
  db = makeTestDb();
  let tick = 0;
  repo = makeRepo(db.d1, {
    adminEmails: new Set(["admin@example.com"]),
    // Strictly increasing timestamps keep ordering deterministic.
    now: () => new Date(Date.UTC(2026, 5, 1) + tick++ * 1000).toISOString(),
  });
  admin = db.addUser("admin", "Ada Admin", "Admin@example.com");
  alice = db.addUser("alice", "Alice Smith");
  bob = db.addUser("bob", "Bob");
});

describe("helpers", () => {
  test("extractMentions finds handles, ignoring code and emails", () => {
    assert.deepEqual(extractMentions("hi @AliceSmith and @bob. mail me at x@y.com"), [
      "AliceSmith",
      "bob",
    ]);
    assert.deepEqual(extractMentions("`@nope` ```\n@neither\n```"), []);
  });

  test("toFtsQuery quotes words as prefixes and drops syntax", () => {
    assert.equal(toFtsQuery(`hello "world" OR-`), `"hello"* "world"* "OR"*`);
    assert.equal(toFtsQuery("  ** "), null);
  });
});

describe("boards", () => {
  test("only admins can create boards", async () => {
    assert.equal(
      await failure(repo.createBoard(alice, { slug: "x-board", name: "X", description: "" })),
      "Forbidden",
    );
    const board = await run(
      repo.createBoard(admin, { slug: "x-board", name: "X", description: "" }),
    );
    assert.equal(board.slug, "x-board");
    assert.equal(
      await failure(repo.createBoard(admin, { slug: "x-board", name: "X", description: "" })),
      "Conflict",
    );
  });

  test("threads are paginated, with pinned threads first", async () => {
    for (let i = 0; i < THREADS_PER_PAGE + 5; i++) {
      await run(repo.createThread(alice, "general", { title: `T${i}`, body: "b" }));
    }
    const pinned = await run(repo.createThread(alice, "general", { title: "Rules", body: "b" }));
    await run(repo.moderateThread(admin, pinned.id, { pinned: true }));

    const page1 = await run(repo.getBoard("general", null));
    assert.deepEqual(
      page1.pinned.map((t) => t.title),
      ["Rules"],
    );
    assert.equal(page1.threads.length, THREADS_PER_PAGE);
    assert.equal(page1.threads[0]!.title, `T${THREADS_PER_PAGE + 4}`);
    assert.ok(page1.nextCursor);

    const page2 = await run(repo.getBoard("general", null, page1.nextCursor!));
    assert.equal(page2.pinned.length, 0);
    assert.deepEqual(
      page2.threads.map((t) => t.title),
      ["T4", "T3", "T2", "T1", "T0"],
    );
    assert.equal(page2.nextCursor, null);

    assert.equal(await failure(repo.getBoard("general", null, "garbage!")), "BadRequest");
  });
});

describe("threads and posts", () => {
  test("posts are paginated in order", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Long", body: "0" }));
    for (let i = 1; i <= POSTS_PER_PAGE + 2; i++) {
      await run(repo.createPost(bob, thread.id, String(i)));
    }
    const page1 = await run(repo.getThread(thread.id, null));
    assert.equal(page1.posts.length, POSTS_PER_PAGE);
    assert.equal(page1.posts[0]!.body, "0");
    const page2 = await run(repo.getThread(thread.id, null, page1.nextCursor!));
    assert.deepEqual(
      page2.posts.map((p) => p.body),
      [String(POSTS_PER_PAGE), String(POSTS_PER_PAGE + 1), String(POSTS_PER_PAGE + 2)],
    );
    assert.equal(page2.nextCursor, null);
  });

  test("author names come from the user, so renames show everywhere", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Hi", body: "b" }));
    db.sqlite.prepare(`UPDATE "user" SET name = 'Alice Jones' WHERE id = 'alice'`).run();
    const view = await run(repo.getThread(thread.id, null));
    assert.equal(view.thread.author, "Alice Jones");
    assert.equal(view.posts[0]!.author, "Alice Jones");
    assert.equal(view.posts[0]!.authorId, "alice");
  });

  test("authors and moderators can edit and delete; others cannot", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Hi", body: "b" }));
    const reply = await run(repo.createPost(bob, thread.id, "reply"));

    assert.equal(await failure(repo.updatePost(alice, reply.id, "hijack")), "Forbidden");
    const edited = await run(repo.updatePost(bob, reply.id, "fixed typo"));
    assert.equal(edited.body, "fixed typo");
    assert.ok(edited.editedAt);

    assert.equal(await failure(repo.updateThread(bob, thread.id, { title: "x" })), "Forbidden");
    assert.equal(
      (await run(repo.updateThread(admin, thread.id, { title: "Hello" }))).title,
      "Hello",
    );

    const opening = (await run(repo.getThread(thread.id, null))).posts[0]!;
    assert.equal(await failure(repo.deletePost(alice, opening.id)), "BadRequest");

    await run(repo.deletePost(bob, reply.id));
    const after = await run(repo.getThread(thread.id, null));
    assert.equal(after.thread.postCount, 1);
    assert.equal(after.thread.lastPostAt, opening.createdAt);

    assert.equal(await failure(repo.deleteThread(bob, thread.id)), "Forbidden");
    await run(repo.deleteThread(alice, thread.id));
    assert.equal(await failure(repo.getThread(thread.id, null)), "NotFound");
    assert.deepEqual(await run(repo.search("Hello")), []);
  });

  test("locked threads only accept moderator posts", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Hi", body: "b" }));
    assert.equal(
      await failure(repo.moderateThread(alice, thread.id, { locked: true })),
      "Forbidden",
    );
    await run(repo.moderateThread(admin, thread.id, { locked: true }));
    assert.equal(await failure(repo.createPost(bob, thread.id, "late")), "Forbidden");
    await run(repo.createPost(admin, thread.id, "closing this"));
  });

  test("the thread author can mark an answer", async () => {
    const thread = await run(repo.createThread(alice, "help", { title: "How?", body: "?" }));
    const answer = await run(repo.createPost(bob, thread.id, "Like this."));
    const other = await run(repo.createThread(bob, "help", { title: "Other", body: "x" }));

    assert.equal(await failure(repo.solveThread(bob, thread.id, answer.id)), "Forbidden");
    assert.equal(
      await failure(
        repo.solveThread(
          alice,
          thread.id,
          (await run(repo.getThread(other.id, null))).posts[0]!.id,
        ),
      ),
      "BadRequest",
    );
    assert.equal(
      (await run(repo.solveThread(alice, thread.id, answer.id))).solvedPostId,
      answer.id,
    );
    assert.equal((await run(repo.solveThread(alice, thread.id, null))).solvedPostId, null);
  });
});

describe("reactions", () => {
  test("toggle per user and emoji", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Hi", body: "b" }));
    const post = (await run(repo.getThread(thread.id, null))).posts[0]!;
    await run(repo.toggleReaction(alice, post.id, "👍"));
    const { reactions } = await run(repo.toggleReaction(bob, post.id, "👍"));
    assert.deepEqual(
      reactions.map((r) => [r.emoji, r.count, r.mine]),
      [["👍", 2, true]],
    );
    await run(repo.toggleReaction(bob, post.id, "👍"));
    const view = await run(repo.getPost(post.id, bob));
    assert.deepEqual(
      view.reactions.map((r) => [r.emoji, r.count, r.mine]),
      [["👍", 1, false]],
    );
  });
});

describe("read state and notifications", () => {
  test("threads track when the viewer last read them", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Hi", body: "b" }));
    const unseen = (await run(repo.getBoard("general", bob))).threads[0]!;
    assert.equal(unseen.lastReadAt, null);

    await run(repo.getThread(thread.id, bob));
    const seen = (await run(repo.getBoard("general", bob))).threads[0]!;
    assert.equal(seen.lastReadAt, seen.lastPostAt);

    await run(repo.createPost(alice, thread.id, "news"));
    const stale = (await run(repo.getBoard("general", bob))).threads[0]!;
    assert.ok(stale.lastPostAt > stale.lastReadAt!);

    // Your own posts count as read.
    const own = (await run(repo.getBoard("general", alice))).threads[0]!;
    assert.equal(own.lastReadAt, own.lastPostAt);
  });

  test("replies notify the thread author, mentions notify the mentioned", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Hi", body: "b" }));
    await run(repo.createPost(bob, thread.id, "Hey @AliceSmith, ask @adaadmin too"));
    await run(repo.createPost(bob, thread.id, "and me? @Bob"));

    const forAlice = await run(repo.listNotifications(alice));
    assert.deepEqual(
      forAlice.map((n) => n.kind),
      ["reply", "mention"],
    );
    assert.equal(forAlice[1]!.actorName, "Bob");
    assert.equal((await run(repo.listNotifications(admin)))[0]!.kind, "mention");
    assert.equal((await run(repo.listNotifications(bob))).length, 0);

    assert.equal((await run(repo.me(alice))).unreadNotifications, 2);
    await run(repo.getThread(thread.id, alice));
    assert.equal((await run(repo.me(alice))).unreadNotifications, 0);

    assert.equal((await run(repo.me(admin))).unreadNotifications, 1);
    await run(repo.markNotificationsRead(admin));
    assert.equal((await run(repo.me(admin))).unreadNotifications, 0);
  });
});

describe("users and roles", () => {
  test("roles come from ADMIN_EMAILS and user_roles", async () => {
    assert.equal((await run(repo.me(admin))).role, "admin");
    assert.equal((await run(repo.me(alice))).role, "member");
    assert.equal(await failure(repo.setRole(alice, "bob", "moderator")), "Forbidden");
    assert.equal((await run(repo.setRole(admin, "bob", "moderator"))).role, "moderator");
    assert.equal(await failure(repo.setRole(admin, "admin", "member")), "BadRequest");

    const thread = await run(repo.createThread(alice, "general", { title: "Hi", body: "b" }));
    await run(repo.moderateThread(bob, thread.id, { pinned: true }));
    await run(repo.setRole(admin, "bob", "member"));
    assert.equal(
      await failure(repo.moderateThread(bob, thread.id, { pinned: false })),
      "Forbidden",
    );
  });

  test("profiles list a user's activity", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Mine", body: "first" }));
    await run(repo.createPost(alice, thread.id, "second"));
    const profile = await run(repo.getUser("alice", null));
    assert.equal(profile.user.handle, "AliceSmith");
    assert.equal(profile.threadCount, 1);
    assert.equal(profile.postCount, 2);
    assert.deepEqual(
      profile.posts.map((p) => p.excerpt),
      ["second", "first"],
    );
    assert.equal(await failure(repo.getUser("nobody", null)), "NotFound");
  });

  test("suggestUsers matches names and handles by prefix", async () => {
    assert.deepEqual(
      (await run(repo.suggestUsers("@alice"))).map((u) => u.handle),
      ["AliceSmith"],
    );
    assert.deepEqual(await run(repo.suggestUsers("%")), []);
  });
});

describe("reports", () => {
  test("moderators see and resolve open reports", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Hi", body: "spam" }));
    const post = (await run(repo.getThread(thread.id, null))).posts[0]!;
    await run(repo.reportPost(bob, post.id, "spam"));

    assert.equal(await failure(repo.listReports(bob)), "Forbidden");
    const reports = await run(repo.listReports(admin));
    assert.equal(reports.length, 1);
    assert.equal(reports[0]!.reporterName, "Bob");
    assert.equal(reports[0]!.post.threadTitle, "Hi");

    await run(repo.resolveReport(admin, reports[0]!.id));
    assert.equal((await run(repo.listReports(admin))).length, 0);
    assert.equal(await failure(repo.resolveReport(admin, reports[0]!.id)), "NotFound");
  });
});

describe("search", () => {
  test("finds posts by body and threads by title, with highlights", async () => {
    const thread = await run(
      repo.createThread(alice, "help", { title: "Deploying workers", body: "How do I deploy?" }),
    );
    await run(repo.createPost(bob, thread.id, "Run the Alchemy deploy command."));

    const byBody = await run(repo.search("alchemy"));
    assert.equal(byBody.length, 1);
    assert.equal(byBody[0]!.excerpt, "Run the \u0002Alchemy\u0003 deploy command.");
    assert.equal(byBody[0]!.boardSlug, "help");

    assert.equal((await run(repo.search("deploy"))).length, 2);
    assert.equal((await run(repo.search("worker"))).length, 1, "prefix match on the title");

    const reply = byBody[0]!;
    await run(repo.updatePost(bob, reply.postId, "Use the CLI."));
    assert.equal((await run(repo.search("alchemy"))).length, 0);
    assert.equal((await run(repo.search("CLI"))).length, 1);
  });
});

describe("subscriptions", () => {
  test("posting subscribes you; subscribers are notified of replies", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Hi", body: "b" }));
    await run(repo.createPost(bob, thread.id, "first reply"));
    // Bob is now subscribed, so Admin's reply notifies both Alice and Bob.
    await run(repo.createPost(admin, thread.id, "another"));
    assert.equal((await run(repo.listNotifications(bob)))[0]!.kind, "reply");
    assert.equal((await run(repo.listNotifications(alice))).length, 2);

    const view = await run(repo.setSubscription(bob, thread.id, false));
    assert.equal(view.subscribed, false);
    await run(repo.createPost(admin, thread.id, "third"));
    assert.equal((await run(repo.listNotifications(bob))).length, 1);
    assert.equal((await run(repo.getThread(thread.id, alice))).thread.subscribed, true);
  });

  test("onNotify receives each new notification", async () => {
    const events: { userId: string; kind: string; threadTitle: string }[] = [];
    const notifying = makeRepo(db.d1, {
      adminEmails: new Set(),
      onNotify: (e) => events.push(...e),
    });
    const thread = await run(
      notifying.createThread(alice, "general", { title: "Ping", body: "b" }),
    );
    await run(notifying.createPost(bob, thread.id, "hey @AdaAdmin"));
    assert.deepEqual(events.map((e) => [e.userId, e.kind, e.threadTitle]).toSorted(), [
      ["admin", "mention", "Ping"],
      ["alice", "reply", "Ping"],
    ]);
  });
});

describe("board management", () => {
  test("admins rename, reorder and delete boards", async () => {
    assert.deepEqual(
      (await run(repo.listBoards())).map((b) => b.slug),
      ["general", "help", "showcase"],
    );
    assert.equal(await failure(repo.reorderBoards(alice, ["help"])), "Forbidden");
    assert.equal(await failure(repo.reorderBoards(admin, ["help", "general"])), "BadRequest");
    const order = await run(repo.reorderBoards(admin, ["showcase", "general", "help"]));
    assert.deepEqual(
      order.map((b) => b.slug),
      ["showcase", "general", "help"],
    );
    const created = await run(
      repo.createBoard(admin, { slug: "news", name: "News", description: "" }),
    );
    assert.equal((await run(repo.listBoards())).at(-1)!.id, created.id);

    assert.equal((await run(repo.updateBoard(admin, "news", { name: "Updates" }))).name, "Updates");
    await run(repo.createThread(alice, "news", { title: "Release", body: "shipped" }));
    await run(repo.deleteBoard(admin, "news"));
    assert.equal(await failure(repo.getBoard("news", null)), "NotFound");
    assert.deepEqual(await run(repo.search("shipped")), []);
  });
});

describe("bans", () => {
  test("banned users can't write until the ban ends", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Hi", body: "b" }));
    assert.equal(await failure(repo.banUser(bob, "alice", { reason: "x", days: 1 })), "Forbidden");
    assert.equal(
      await failure(repo.banUser(admin, "admin", { reason: "x", days: 1 })),
      "BadRequest",
    );
    const ban = await run(repo.banUser(admin, "bob", { reason: "spam", days: 1 }));
    assert.ok(ban.until);

    assert.equal(await failure(repo.createPost(bob, thread.id, "hi")), "Forbidden");
    assert.equal(
      await failure(repo.createThread(bob, "general", { title: "x", body: "y" })),
      "Forbidden",
    );
    assert.equal((await run(repo.me(bob))).ban?.reason, "spam");
    assert.equal((await run(repo.getUser("bob", admin))).ban?.reason, "spam");
    assert.equal((await run(repo.getUser("bob", alice))).ban, null, "only moderators see bans");

    await run(repo.unbanUser(admin, "bob"));
    await run(repo.createPost(bob, thread.id, "back"));
  });

  test("timed bans expire", async () => {
    let clock = Date.UTC(2026, 0, 1);
    const timed = makeRepo(db.d1, {
      adminEmails: new Set(["admin@example.com"]),
      now: () => new Date(clock).toISOString(),
    });
    await run(timed.banUser(admin, "bob", { reason: "cool down", days: 2 }));
    assert.equal(await failure(timed.ensureCanWrite(bob)), "Forbidden");
    clock += 3 * 86_400_000;
    await run(timed.ensureCanWrite(bob));
  });
});

describe("users by handle", () => {
  test("getUser accepts @handle", async () => {
    assert.equal((await run(repo.getUser("@alicesmith", null))).user.id, "alice");
    assert.equal(await failure(repo.getUser("@nobody", null)), "NotFound");
  });
});

describe("search filters", () => {
  test("by board, author and solved state", async () => {
    const q = await run(
      repo.createThread(alice, "help", { title: "Widget question", body: "widget?" }),
    );
    const answer = await run(repo.createPost(bob, q.id, "widget answer"));
    await run(repo.createThread(bob, "general", { title: "Widget news", body: "widget!" }));
    assert.equal((await run(repo.search("widget"))).length, 3);
    assert.equal((await run(repo.search("widget", { board: "help" }))).length, 2);
    assert.equal((await run(repo.search("widget", { authorId: "bob" }))).length, 2);
    assert.equal((await run(repo.search("widget", { solved: true }))).length, 0);
    await run(repo.solveThread(alice, q.id, answer.id));
    assert.equal((await run(repo.search("widget", { solved: true }))).length, 2);
    assert.equal((await run(repo.search("widget", { solved: false }))).length, 1);
  });
});

describe("uploads", () => {
  test("only unreferenced, old uploads are orphans", async () => {
    await run(repo.recordUpload(alice, "alice/used"));
    await run(repo.recordUpload(alice, "alice/unused"));
    await run(
      repo.createThread(alice, "general", { title: "Pic", body: "![x](/api/uploads/alice/used)" }),
    );
    assert.deepEqual(await run(repo.orphanedUploads("2000-01-01T00:00:00.000Z")), []);
    assert.deepEqual(await run(repo.orphanedUploads("2100-01-01T00:00:00.000Z")), ["alice/unused"]);
    await run(repo.forgetUploads(["alice/unused"]));
    assert.deepEqual(await run(repo.orphanedUploads("2100-01-01T00:00:00.000Z")), []);
  });
});

describe("settings, digests and push", () => {
  test("digests list unread notifications once", async () => {
    await run(repo.updateSettings(alice, { emailDigest: true }));
    assert.equal((await run(repo.me(alice))).emailDigest, true);
    const thread = await run(repo.createThread(alice, "general", { title: "Hi", body: "b" }));
    await run(repo.createPost(bob, thread.id, "reply"));
    const digests = await run(repo.pendingDigests());
    assert.equal(digests.length, 1);
    assert.equal(digests[0]!.user.email, "alice@example.com");
    assert.equal(digests[0]!.items[0]!.thread_title, "Hi");
    await run(repo.markDigestSent("alice", "2100-01-01T00:00:00.000Z"));
    assert.equal((await run(repo.pendingDigests())).length, 0);
  });

  test("push subscriptions belong to their user", async () => {
    const sub = { endpoint: "https://push.example/1", p256dh: "k", auth: "a" };
    assert.equal(
      await failure(repo.savePushSubscription(alice, { ...sub, endpoint: "http://x" })),
      "BadRequest",
    );
    await run(repo.savePushSubscription(alice, sub));
    assert.equal((await run(repo.pushSubscriptionsFor(["alice", "bob"]))).length, 1);
    await run(repo.deletePushSubscription(sub.endpoint, bob));
    assert.equal((await run(repo.pushSubscriptionsFor(["alice"]))).length, 1);
    await run(repo.deletePushSubscription(sub.endpoint, alice));
    assert.equal((await run(repo.pushSubscriptionsFor(["alice"]))).length, 0);
  });
});

describe("accounts", () => {
  test("export contains the user's data", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Mine", body: "b" }));
    await run(
      repo.toggleReaction(alice, (await run(repo.getThread(thread.id, null))).posts[0]!.id, "👍"),
    );
    const data = await run(repo.exportAccount(alice));
    assert.equal((data.user as { email: string }).email, "alice@example.com");
    assert.equal(data.threads.length, 1);
    assert.equal(data.posts.length, 1);
    assert.equal(data.reactions.length, 1);
  });

  test("deleting keeps content as 'Deleted user' by default", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Mine", body: "b" }));
    await run(repo.createPost(bob, thread.id, "reply"));
    await run(repo.deleteAccount(alice, false));
    const view = await run(repo.getThread(thread.id, null));
    assert.equal(view.thread.author, "Deleted user");
    assert.equal(view.posts[0]!.author, "Deleted user");
    assert.equal(view.posts[0]!.authorId, null);
    assert.equal(await failure(repo.getUser("alice", null)), "NotFound");
  });

  test("deleting with content removes threads and replies and fixes counts", async () => {
    const own = await run(repo.createThread(alice, "general", { title: "Mine", body: "mine" }));
    const other = await run(repo.createThread(bob, "general", { title: "Bob's", body: "b" }));
    await run(repo.createPost(alice, other.id, "alice reply"));
    await run(repo.createPost(bob, own.id, "bob in alice thread"));
    await run(repo.deleteAccount(alice, true));
    assert.equal(await failure(repo.getThread(own.id, null)), "NotFound");
    const view = await run(repo.getThread(other.id, null));
    assert.equal(view.thread.postCount, 1);
    assert.deepEqual(await run(repo.search("alice")), []);
    assert.deepEqual(await run(repo.search("mine")), []);
  });
});

describe("stats", () => {
  test("moderators see totals and a 30-day series", async () => {
    await run(repo.createThread(alice, "general", { title: "Hi", body: "b" }));
    assert.equal(await failure(repo.stats(alice)), "Forbidden");
    const s = await run(repo.stats(admin));
    assert.equal(s.users, 3);
    assert.equal(s.posts, 1);
    assert.equal(s.activeUsers7d, 1);
    assert.equal(s.postsPerDay.length, 30);
    assert.equal(
      s.postsPerDay.reduce((n, d) => n + d.posts, 0),
      1,
    );
  });
});
