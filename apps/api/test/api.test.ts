// Integration tests: real HTTP requests through the API's routing, schemas, error mapping,
// auth and side effects (live broadcasts, push), with the Worker's bindings replaced by
// in-memory ones. Only the Cloudflare glue in worker.ts is left out.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import { type ApiDeps, apiPlatform, makeApiLayer, type PushMessage } from "../src/api.ts";
import { ClientConfig } from "../src/domain.ts";
import { type Actor, makeRepo } from "../src/repo.ts";
import { makeTestDb } from "./sqlite-d1.ts";

let fetchApi: (
  path: string,
  init?: RequestInit & { as?: string; lang?: string },
) => Promise<Response>;
let broadcasts: [string, unknown][];
let pushes: PushMessage[];
let deletedFiles: [string, boolean][];
let announced: { title: string; board: string; author: string; tags: readonly string[] }[];
let writesAllowed: boolean;
let users: Record<string, Actor>;

beforeEach(() => {
  const db = makeTestDb();
  users = {
    admin: db.addUser("admin", "Ada Admin", "admin@example.com"),
    alice: db.addUser("alice", "Alice Smith"),
    bob: db.addUser("bob", "Bob"),
    newbie: db.addUser("newbie", "Nina", "nina@example.com", { onboarded: false }),
  };
  broadcasts = [];
  pushes = [];
  deletedFiles = [];
  announced = [];
  writesAllowed = true;
  const deps: ApiDeps<never> = {
    repo: (lang, hooks) =>
      Effect.succeed(
        makeRepo(db.d1, { adminEmails: new Set(["admin@example.com"]), lang, ...hooks }),
      ),
    // Tests sign in with a header instead of a Better Auth cookie.
    viewer: (headers) => Effect.succeed(users[headers.get("x-test-user") ?? ""] ?? null),
    allowWrite: () => Effect.sync(() => writesAllowed),
    verifyHuman: null,
    broadcast: (room, event) => Effect.sync(() => void broadcasts.push([room, event])),
    deliverPush: (messages) => Effect.sync(() => void pushes.push(...messages)),
    deleteUserFiles: (userId, all) => Effect.sync(() => void deletedFiles.push([userId, all])),
    announce: (thread) => Effect.sync(() => void announced.push(thread)),
    config: new ClientConfig({
      turnstileSiteKey: null,
      vapidPublicKey: "KEY",
      emailEnabled: false,
      githubAuth: false,
      magicLinkAuth: false,
    }),
  };
  const { handler } = HttpRouter.toWebHandler(
    // The API never touches files (no multipart uploads), so a no-op file system will do.
    makeApiLayer(deps).pipe(Layer.provide([apiPlatform, FileSystem.layerNoop({})])),
    { disableLogger: true },
  );
  fetchApi = (path, { as, lang, headers, ...init } = {}) =>
    handler(
      new Request(`http://localhost${path}`, {
        ...init,
        headers: {
          "content-type": "application/json",
          ...(as ? { "x-test-user": as } : {}),
          ...(lang ? { "accept-language": lang } : {}),
          ...(headers as Record<string, string>),
        },
      }),
    );
});

const json = async (res: Response) => (await res.json()) as any;
const post = (path: string, body: unknown, as?: string, method = "POST") =>
  fetchApi(path, { method, body: JSON.stringify(body), as });

describe("routing and validation", () => {
  test("public reads work signed out; writes need a session", async () => {
    const boards = await fetchApi("/api/boards");
    assert.equal(boards.status, 200);
    assert.deepEqual(
      (await json(boards)).map((b: { slug: string }) => b.slug),
      ["general", "help", "showcase"],
    );

    const denied = await post("/api/boards/general/threads", { title: "Hi", body: "b" });
    assert.equal(denied.status, 401);
    assert.equal((await json(denied)).message, "Please sign in first.");
    assert.equal((await fetchApi("/api/me")).status, 200);
    assert.equal(await (await fetchApi("/api/me")).text(), "null");
  });

  test("request bodies and parameters are validated by the schemas", async () => {
    const empty = await post("/api/boards/general/threads", { title: "", body: "b" }, "alice");
    assert.equal(empty.status, 400);
    const badEmoji = await post("/api/posts/x/reactions", { emoji: "🦄" }, "alice");
    assert.equal(badEmoji.status, 400);
    const badSlug = await post(
      "/api/boards",
      { slug: "No Spaces", name: "x", description: "" },
      "admin",
    );
    assert.equal(badSlug.status, 400);
    assert.equal((await fetchApi("/api/threads/missing")).status, 404);
  });

  test("errors come back in the client's language", async () => {
    const res = await fetchApi("/api/boards/nope", { lang: "de-DE,de;q=0.9" });
    assert.equal(res.status, 404);
    assert.equal((await json(res)).message, "Board „nope“ nicht gefunden.");
    const en = await fetchApi("/api/boards/nope", { lang: "en-US" });
    assert.equal((await json(en)).message, 'Board "nope" not found.');
  });

  test("the rate limit answers 429", async () => {
    writesAllowed = false;
    const res = await post("/api/boards/general/threads", { title: "Hi", body: "b" }, "alice");
    assert.equal(res.status, 429);
  });

  test("role checks map to 403", async () => {
    const res = await post("/api/boards", { slug: "news", name: "News", description: "" }, "alice");
    assert.equal(res.status, 403);
    assert.equal(
      (await post("/api/boards", { slug: "news", name: "News", description: "" }, "admin")).status,
      200,
    );
  });
});

describe("side effects", () => {
  test("posting broadcasts to the thread and pushes to followers and mentions", async () => {
    const thread = await json(
      await post("/api/boards/general/threads", { title: "Hi", body: "b" }, "alice"),
    );
    const reply = await json(
      await post(`/api/threads/${thread.id}/posts`, { body: "hey @AdaAdmin" }, "bob"),
    );
    assert.deepEqual(broadcasts, [[thread.id, { type: "post", postId: reply.id }]]);
    assert.deepEqual(pushes.map((p) => [p.userId, p.title, p.body]).toSorted(), [
      ["admin", "Bob", "Hi"],
      ["alice", "Bob", "Hi"],
    ]);
    assert.equal(pushes[0]!.url, `/t/${thread.id}#p-${reply.id}`);
  });

  test("private messages broadcast to the conversation and push to the recipient", async () => {
    const page = await json(
      await post("/api/conversations", { userId: "bob", body: "Hi Bob" }, "alice"),
    );
    const id = page.conversation.id;
    assert.deepEqual(
      pushes.map((p) => [p.userId, p.url]),
      [["bob", `/messages/${id}`]],
    );
    assert.equal(broadcasts[0]![0], `dm:${id}`);
    assert.equal((await fetchApi(`/api/conversations/${id}`, { as: "admin" })).status, 404);
    const forBob = await json(await fetchApi(`/api/conversations/${id}`, { as: "bob" }));
    assert.deepEqual(
      forBob.messages.map((x: { body: string }) => x.body),
      ["Hi Bob"],
    );
  });

  test("polls, tags and revisions round-trip over HTTP", async () => {
    const thread = await json(
      await post(
        "/api/boards/general/threads",
        {
          title: "Lunch",
          body: "v1",
          tags: ["food"],
          poll: { question: "Where?", options: ["A", "B"], multiple: false },
        },
        "alice",
      ),
    );
    assert.deepEqual(thread.tags, ["food"]);
    const view = await json(await fetchApi(`/api/threads/${thread.id}`, { as: "bob" }));
    const optionB = view.poll.options[1].id;
    const voted = await json(
      await post(`/api/threads/${thread.id}/poll/vote`, { optionIds: [optionB] }, "bob", "PUT"),
    );
    assert.deepEqual(voted.myVotes, [optionB]);

    const postId = view.posts[0].id;
    await post(`/api/posts/${postId}`, { body: "v2" }, "alice", "PATCH");
    const history = await json(await fetchApi(`/api/posts/${postId}/revisions`, { as: "alice" }));
    assert.deepEqual(
      history.map((r: { body: string }) => r.body),
      ["v1"],
    );
    assert.equal((await fetchApi(`/api/posts/${postId}/revisions`, { as: "bob" })).status, 403);

    const tagged = await json(await fetchApi("/api/boards/general?tag=food"));
    assert.equal(tagged.threads.length, 1);
  });

  test("deleting an account removes its files", async () => {
    const res = await post("/api/me/delete", { deleteContent: true, confirm: "DELETE" }, "bob");
    assert.equal(res.status, 204);
    assert.deepEqual(deletedFiles, [["bob", true]]);
    const wrongConfirm = await post(
      "/api/me/delete",
      { deleteContent: false, confirm: "yes" },
      "alice",
    );
    assert.equal(wrongConfirm.status, 400);
  });

  test("config exposes which integrations are on", async () => {
    assert.deepEqual(await json(await fetchApi("/api/config")), {
      turnstileSiteKey: null,
      vapidPublicKey: "KEY",
      emailEnabled: false,
      githubAuth: false,
      magicLinkAuth: false,
    });
  });
});

describe("announcements", () => {
  test("new threads are announced, replies are not", async () => {
    const thread = await json(
      await post(
        "/api/boards/help/threads",
        { title: "Stuck", body: "help", tags: ["deploy"] },
        "alice",
      ),
    );
    await post(`/api/threads/${thread.id}/posts`, { body: "same here" }, "bob");
    assert.deepEqual(
      announced.map(({ title, board, author, tags }) => ({ title, board, author, tags })),
      [{ title: "Stuck", board: "help", author: "Alice Smith", tags: ["deploy"] }],
    );
  });

  test("members who haven't confirmed the rules can't post until they do", async () => {
    const res = await post("/api/boards/help/threads", { title: "x", body: "y" }, "newbie");
    assert.equal(res.status, 403);
    assert.match((await json(res)).message, /house rules/);
    const me = await json(
      await post("/api/me/onboarding", { acceptRules: true, handle: "nina" }, "newbie"),
    );
    assert.equal(me.onboarded, true);
    assert.equal(
      (await post("/api/boards/help/threads", { title: "x", body: "y" }, "newbie")).status,
      200,
    );
    const refused = await post("/api/me/onboarding", { acceptRules: false }, "newbie");
    assert.equal(refused.status, 400, "the rules must be accepted");
  });
});
