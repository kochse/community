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
    assert.equal(reports[0]!.post?.threadTitle, "Hi");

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

describe("handles", () => {
  test("are unique, derived from names, and changeable", async () => {
    db.addUser("alice2", "Alice Smith");
    assert.equal((await run(repo.me(alice))).handle, "AliceSmith");
    assert.equal((await run(repo.getUser("alice2", null))).user.handle, "AliceSmith2");
    assert.equal((await run(repo.getUser("@alicesmith2", null))).user.id, "alice2");

    // Mentions reach exactly one person.
    const thread = await run(
      repo.createThread(bob, "general", { title: "Hi", body: "@AliceSmith2 hi" }),
    );
    assert.equal((await run(repo.listNotifications(alice))).length, 0);
    assert.ok(thread);

    assert.equal(await failure(repo.updateSettings(bob, { handle: "a b" })), "BadRequest");
    assert.equal(await failure(repo.updateSettings(bob, { handle: "alicesmith" })), "Conflict");
    assert.equal((await run(repo.updateSettings(bob, { handle: "@builder" }))).handle, "builder");
    assert.equal((await run(repo.getUser("@Builder", null))).user.id, "bob");
  });

  test("non-Latin and short names get usable handles", async () => {
    db.addUser("jo", "Jö");
    db.addUser("cn", "李");
    assert.match((await run(repo.getUser("jo", null))).user.handle, /^[A-Za-z0-9_]{3,30}$/);
    assert.match((await run(repo.getUser("cn", null))).user.handle, /^user/);
  });
});

describe("messages in German", () => {
  test("follow the repo's language", async () => {
    const german = makeRepo(db.d1, { adminEmails: new Set(), lang: "de" });
    const error = await Effect.runPromise(Effect.flip(german.getBoard("nope", null)));
    assert.equal(error.message, "Board „nope“ nicht gefunden.");
  });
});

describe("tags", () => {
  test("are validated, shown on threads and filter boards and search", async () => {
    assert.equal(
      await failure(
        repo.createThread(alice, "general", { title: "x", body: "y", tags: ["Bad Tag"] }),
      ),
      "BadRequest",
    );
    const tagged = await run(
      repo.createThread(alice, "general", {
        title: "Deploy",
        body: "widget",
        tags: ["Deploy", "help", "deploy"],
      }),
    );
    assert.deepEqual(tagged.tags, ["deploy", "help"]);
    await run(repo.createThread(bob, "general", { title: "Other", body: "widget" }));

    const board = await run(repo.getBoard("general", null, undefined, "deploy"));
    assert.deepEqual(
      board.threads.map((t) => t.title),
      ["Deploy"],
    );
    assert.deepEqual(
      board.tags.map((t) => [t.tag, t.count]),
      [
        ["deploy", 1],
        ["help", 1],
      ],
    );
    assert.equal((await run(repo.search("widget", { tag: "help" }))).length, 1);

    const retagged = await run(repo.updateThread(alice, tagged.id, { tags: ["ops"] }));
    assert.deepEqual(retagged.tags, ["ops"]);
    assert.equal(retagged.title, "Deploy");
  });
});

describe("polls", () => {
  test("single and multiple choice, closing", async () => {
    assert.equal(
      await failure(
        repo.createThread(alice, "general", {
          title: "Q",
          body: "b",
          poll: { question: "?", options: ["only one"], multiple: false },
        }),
      ),
      "BadRequest",
    );
    const thread = await run(
      repo.createThread(alice, "general", {
        title: "Lunch?",
        body: "Vote!",
        poll: { question: "Where?", options: ["Pizza", "Sushi", "Pizza"], multiple: false },
      }),
    );
    assert.ok(thread.hasPoll);
    const poll = (await run(repo.getThread(thread.id, bob))).poll!;
    assert.deepEqual(
      poll.options.map((o) => o.label),
      ["Pizza", "Sushi"],
    );
    const [pizza, sushi] = poll.options.map((o) => o.id);

    assert.equal(await failure(repo.vote(bob, thread.id, [pizza!, sushi!])), "BadRequest");
    assert.equal(await failure(repo.vote(bob, thread.id, ["nope"])), "BadRequest");
    await run(repo.vote(bob, thread.id, [pizza!]));
    const after = await run(repo.vote(alice, thread.id, [sushi!]));
    assert.deepEqual(
      after.options.map((o) => o.votes),
      [1, 1],
    );
    assert.deepEqual(after.myVotes, [sushi]);
    assert.equal(after.voters, 2);

    // Changing a vote replaces it.
    const changed = await run(repo.vote(bob, thread.id, [sushi!]));
    assert.deepEqual(
      changed.options.map((o) => o.votes),
      [0, 2],
    );

    assert.equal(await failure(repo.closePoll(bob, thread.id, true)), "Forbidden");
    await run(repo.closePoll(alice, thread.id, true));
    assert.equal(await failure(repo.vote(bob, thread.id, [pizza!])), "Forbidden");
  });
});

describe("revisions and the moderation log", () => {
  test("edits keep earlier versions; moderator actions are logged", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Hi", body: "v1" }));
    const post = (await run(repo.getThread(thread.id, null))).posts[0]!;
    await run(repo.updatePost(alice, post.id, "v2"));
    await run(repo.updatePost(admin, post.id, "v3"));

    const history = await run(repo.revisions(alice, post.id));
    assert.deepEqual(
      history.map((r) => [r.body, r.editorName]),
      [
        ["v1", "Alice Smith"],
        ["v2", "Ada Admin"],
      ],
    );
    assert.equal(await failure(repo.revisions(bob, post.id)), "Forbidden");
    assert.equal((await run(repo.revisions(admin, post.id))).length, 2);

    await run(repo.moderateThread(admin, thread.id, { pinned: true }));
    await run(repo.banUser(admin, "bob", { reason: "spam", days: 1 }));
    assert.equal(await failure(repo.listModLog(alice)), "Forbidden");
    const log = await run(repo.listModLog(admin));
    assert.deepEqual(
      log.map((e) => e.action),
      ["user.ban", "thread.pin", "post.edit"],
    );
    assert.equal(log[0]!.actorName, "Ada Admin");
    // Alice's own edit is not a moderator action.
    assert.equal(log.filter((e) => e.action === "post.edit").length, 1);
  });
});

describe("private messages", () => {
  test("conversations, unread counts, blocking", async () => {
    const sent: string[] = [];
    const notifying = makeRepo(db.d1, {
      adminEmails: new Set(),
      now: () => new Date(Date.UTC(2026, 5, 1) + sent.length * 1000 + Math.random()).toISOString(),
      onMessage: (e) => sent.push(e.userId),
    });
    assert.equal(await failure(notifying.startConversation(alice, "alice", "hi me")), "BadRequest");
    const page = await run(notifying.startConversation(alice, "bob", "Hi Bob"));
    assert.equal(page.conversation.other?.id, "bob");
    assert.deepEqual(
      page.messages.map((x) => x.body),
      ["Hi Bob"],
    );
    assert.deepEqual(sent, ["bob"]);

    assert.equal((await run(notifying.me(bob))).unreadMessages, 1);
    assert.equal((await run(notifying.me(alice))).unreadMessages, 0);
    const list = await run(notifying.listConversations(bob));
    assert.equal(list[0]!.unread, true);
    assert.equal(list[0]!.lastMessage, "Hi Bob");

    // Reading clears it; the same pair reuses the conversation.
    await run(notifying.getConversation(bob, page.conversation.id));
    assert.equal((await run(notifying.me(bob))).unreadMessages, 0);
    const again = await run(notifying.startConversation(bob, "alice", "Hey!"));
    assert.equal(again.conversation.id, page.conversation.id);
    assert.deepEqual(
      again.messages.map((x) => x.body),
      ["Hi Bob", "Hey!"],
    );

    // Outsiders can't read it.
    assert.equal(await failure(notifying.getConversation(admin, page.conversation.id)), "NotFound");
    assert.equal(await run(notifying.isMember(admin, page.conversation.id)), false);

    await run(notifying.setBlocked(bob, "alice", true));
    assert.equal((await run(notifying.getUser("alice", bob))).blocked, true);
    assert.equal(
      await failure(notifying.sendMessage(alice, page.conversation.id, "?")),
      "Forbidden",
    );
    await run(notifying.setBlocked(bob, "alice", false));
    await run(notifying.sendMessage(alice, page.conversation.id, "ok"));
  });

  test("pages go back in time", async () => {
    const page = await run(repo.startConversation(alice, "bob", "m0"));
    for (let i = 1; i <= 55; i++) await run(repo.sendMessage(alice, page.conversation.id, `m${i}`));
    const latest = await run(repo.getConversation(bob, page.conversation.id));
    assert.equal(latest.messages.length, 50);
    assert.equal(latest.messages.at(-1)!.body, "m55");
    const older = await run(repo.getConversation(bob, page.conversation.id, latest.nextCursor!));
    assert.deepEqual(
      older.messages.map((x) => x.body),
      ["m0", "m1", "m2", "m3", "m4", "m5"],
    );
    assert.equal(older.nextCursor, null);
  });
});

describe("reported private messages", () => {
  test("members report the other's message; moderators see only it and may delete it", async () => {
    const page = await run(repo.startConversation(alice, "bob", "hello"));
    const rude = await run(repo.sendMessage(bob, page.conversation.id, "rude words"));
    await run(repo.sendMessage(alice, page.conversation.id, "private stuff"));

    assert.equal(await failure(repo.reportMessage(alice, page.messages[0]!.id, "own")), "NotFound");
    assert.equal(await failure(repo.reportMessage(admin, rude.id, "outsider")), "NotFound");
    await run(repo.reportMessage(alice, rude.id, "harassment"));

    const reports = await run(repo.listReports(admin));
    assert.equal(reports.length, 1);
    assert.equal(reports[0]!.kind, "message");
    assert.equal(reports[0]!.message?.body, "rude words");
    assert.equal(reports[0]!.message?.author, "Bob");
    assert.ok(!JSON.stringify(reports).includes("private stuff"), "no other messages leak");

    // Moderators can't delete unreported messages, only reported ones.
    assert.equal(await failure(repo.deleteMessage(admin, page.messages[0]!.id)), "Forbidden");
    assert.equal(await run(repo.deleteMessage(admin, rude.id)), page.conversation.id);
    const after = await run(repo.getConversation(alice, page.conversation.id));
    assert.deepEqual(
      after.messages.map((x) => x.body),
      ["hello", "private stuff"],
    );
    assert.equal((await run(repo.listModLog(admin)))[0]!.action, "message.delete");
    // Deleting the message removed its report too.
    assert.equal((await run(repo.listReports(admin))).length, 0);
  });

  test("resolving works for message reports", async () => {
    const page = await run(repo.startConversation(alice, "bob", "hi"));
    const reply = await run(repo.sendMessage(bob, page.conversation.id, "spam"));
    await run(repo.reportMessage(alice, reply.id, "spam"));
    const [report] = await run(repo.listReports(admin));
    await run(repo.resolveReport(admin, report!.id));
    assert.equal((await run(repo.listReports(admin))).length, 0);
  });
});

describe("bookmarks and board read state", () => {
  test("bookmarks are per user", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "Keep", body: "b" }));
    assert.equal((await run(repo.setBookmark(bob, thread.id, true))).bookmarked, true);
    assert.deepEqual(
      (await run(repo.listBookmarks(bob))).map((t) => t.title),
      ["Keep"],
    );
    assert.deepEqual(await run(repo.listBookmarks(alice)), []);
    assert.equal((await run(repo.getThread(thread.id, alice))).thread.bookmarked, false);
    await run(repo.setBookmark(bob, thread.id, false));
    assert.deepEqual(await run(repo.listBookmarks(bob)), []);
  });

  test("marking a board read clears its unread threads and notifications", async () => {
    const thread = await run(repo.createThread(alice, "general", { title: "One", body: "b" }));
    await run(repo.createThread(alice, "general", { title: "Two", body: "@Bob hi" }));
    await run(repo.createPost(alice, thread.id, "more"));
    const unread = (await run(repo.getBoard("general", bob))).threads.filter(
      (t) => t.lastReadAt === null || t.lastPostAt > t.lastReadAt,
    );
    assert.equal(unread.length, 2);
    assert.equal((await run(repo.me(bob))).unreadNotifications, 1);
    await run(repo.markBoardRead(bob, "general"));
    const board = await run(repo.getBoard("general", bob));
    assert.ok(board.threads.every((t) => t.lastReadAt === t.lastPostAt));
    assert.equal((await run(repo.me(bob))).unreadNotifications, 0);
  });
});

describe("reputation and badges", () => {
  test("come from posts, accepted answers and reactions by others", async () => {
    const q = await run(repo.createThread(alice, "help", { title: "Q", body: "?" }));
    const answer = await run(repo.createPost(bob, q.id, "A"));
    await run(repo.solveThread(alice, q.id, answer.id));
    await run(repo.toggleReaction(alice, answer.id, "👍"));
    await run(repo.toggleReaction(bob, answer.id, "🎉")); // own reaction doesn't count

    const profile = await run(repo.getUser("bob", null));
    assert.equal(profile.acceptedAnswers, 1);
    assert.equal(profile.reactionsReceived, 1);
    assert.equal(profile.reputation, 15 + 2 + 1);
    assert.deepEqual(profile.badges, ["first-post", "helper"]);

    // Solving your own question earns nothing.
    const own = await run(repo.createThread(alice, "help", { title: "Mine", body: "?" }));
    const mine = await run(repo.createPost(alice, own.id, "never mind"));
    await run(repo.solveThread(alice, own.id, mine.id));
    assert.equal((await run(repo.getUser("alice", null))).acceptedAnswers, 0);

    const view = await run(repo.getThread(q.id, null));
    assert.equal(view.posts[1]!.authorReputation, 18);
  });
});

describe("onboarding", () => {
  test("new members confirm the rules before writing", async () => {
    const newbie = db.addUser("newbie", "", "new@example.com", { onboarded: false });
    assert.equal((await run(repo.me(newbie))).onboarded, false);
    assert.equal(
      await failure(repo.createThread(newbie, "general", { title: "Hi", body: "b" })),
      "Forbidden",
    );
    assert.equal(
      await failure(repo.onboard(newbie, { name: "Nina", handle: "alicesmith" })),
      "Conflict",
    );
    assert.equal((await run(repo.getUser("newbie", null))).user.name, "", "nothing saved");
    const me = await run(repo.onboard(newbie, { name: "Nina", handle: "nina", emailDigest: true }));
    assert.equal(me.onboarded, true);
    assert.equal(me.name, "Nina");
    assert.equal(me.handle, "nina");
    assert.equal(me.emailDigest, true);
    await run(
      repo.createThread({ ...newbie, name: "Nina" }, "general", { title: "Hi", body: "b" }),
    );
  });
});
