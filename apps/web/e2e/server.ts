// End-to-end test server: the built SPA plus the API's data layer (repo.ts) over in-memory
// SQLite. It mirrors the Worker's routes but not its wiring (Better Auth, rate limits, R2,
// Durable Objects), so sign-in is `GET /api/test/login?as=<user>` and live updates are off.
// Run `ng build` first; Playwright starts this via playwright.config.ts.
import { createServer, type IncomingMessage } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import * as Effect from "effect/Effect";
import { renderRss } from "../../api/src/feed.ts";
import { type Actor, makeRepo, type Repo } from "../../api/src/repo.ts";
import { parseGitHubUrl } from "../../api/src/unfurl.ts";
import { makeTestDb } from "../../api/test/sqlite-d1.ts";

const PORT = Number(process.env["PORT"] ?? 4321);
const dist = new URL("../dist/web/browser/", import.meta.url);

let repo: Repo;
let users: Record<string, Actor>;
const uploads = new Map<string, { type: string; body: Buffer }>();

/** Runs a seeding step; seed data is valid, so failures are bugs. */
const run = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e as Effect.Effect<A>);

const seed = async () => {
  const db = makeTestDb();
  users = {
    admin: db.addUser("admin", "Ada Admin", "admin@example.com"),
    alice: db.addUser("alice", "Alice Smith"),
    bob: db.addUser("bob", "Bob Builder"),
  };
  // Seed data is spread over the last two weeks; new writes happen "now".
  let clock = Date.now() - 14 * 86_400_000;
  repo = makeRepo(db.d1, {
    adminEmails: new Set(["admin@example.com"]),
    now: () => new Date(clock < Date.now() ? (clock += 3 * 3_600_000) : Date.now()).toISOString(),
  });
  const { admin, alice, bob } = users as Record<string, Actor>;
  const rules = await run(
    repo.createThread(admin!, "general", {
      title: "Welcome & community rules",
      body: "Be kind. **No spam.**",
    }),
  );
  await run(repo.moderateThread(admin!, rules.id, { pinned: true }));
  const help = await run(
    repo.createThread(alice!, "help", {
      title: "How do I deploy to Cloudflare?",
      body: "I ran `pnpm deploy` but get an auth error.",
      tags: ["cloudflare", "deploy"],
    }),
  );
  const answer = await run(
    repo.createPost(bob!, help.id, "Run the profile setup first, @AliceSmith."),
  );
  await run(repo.solveThread(alice!, help.id, answer.id));
  await run(repo.toggleReaction(alice!, answer.id, "👍"));
  for (let i = 1; i <= 5; i++) {
    await run(
      repo.createThread(i % 2 ? bob! : alice!, "general", {
        title: `Topic ${i}`,
        body: `Deploy notes number ${i}.`,
      }),
    );
  }
  const show = await run(
    repo.createThread(bob!, "showcase", { title: "My side project", body: "Look at this!" }),
  );
  const spam = await run(repo.createPost(alice!, show.id, "Buy cheap stuff"));
  await run(repo.reportPost(bob!, spam.id, "Spam"));
};

type Handler = (
  match: RegExpExecArray,
  body: Record<string, any>,
  me: Actor | null,
  url: URL,
) => Effect.Effect<unknown, unknown>;

const routes: [string, RegExp, Handler][] = [
  [
    "GET",
    /^\/api\/config$/,
    () =>
      Effect.succeed({
        turnstileSiteKey: null,
        vapidPublicKey: null,
        emailEnabled: true,
        githubAuth: true,
      }),
  ],
  ["GET", /^\/api\/boards$/, () => repo.listBoards()],
  ["PUT", /^\/api\/boards$/, (_m, b, me) => repo.reorderBoards(me!, b["slugs"])],
  ["POST", /^\/api\/boards$/, (_m, b, me) => repo.createBoard(me!, b as never)],
  [
    "GET",
    /^\/api\/boards\/([^/]+)$/,
    (m, _b, me, u) =>
      repo.getBoard(
        m[1]!,
        me,
        u.searchParams.get("cursor") ?? undefined,
        u.searchParams.get("tag") ?? undefined,
      ),
  ],
  ["PATCH", /^\/api\/boards\/([^/]+)$/, (m, b, me) => repo.updateBoard(me!, m[1]!, b)],
  ["DELETE", /^\/api\/boards\/([^/]+)$/, (m, _b, me) => repo.deleteBoard(me!, m[1]!)],
  [
    "POST",
    /^\/api\/boards\/([^/]+)\/threads$/,
    (m, b, me) => repo.createThread(me!, m[1]!, b as never),
  ],
  [
    "GET",
    /^\/api\/feed$/,
    (_m, _b, me, u) =>
      repo.listFeed(me, {
        filter: (u.searchParams.get("filter") as "active" | "unsolved" | "following") ?? undefined,
        tag: u.searchParams.get("tag") ?? undefined,
        cursor: u.searchParams.get("cursor") ?? undefined,
      }),
  ],
  ["GET", /^\/api\/tags$/, () => repo.listTags()],
  [
    "GET",
    /^\/api\/threads\/([^/]+)$/,
    (m, _b, me, u) => repo.getThread(m[1]!, me, u.searchParams.get("cursor") ?? undefined),
  ],
  ["PATCH", /^\/api\/threads\/([^/]+)$/, (m, b, me) => repo.updateThread(me!, m[1]!, b as never)],
  ["DELETE", /^\/api\/threads\/([^/]+)$/, (m, _b, me) => repo.deleteThread(me!, m[1]!)],
  [
    "PATCH",
    /^\/api\/threads\/([^/]+)\/moderation$/,
    (m, b, me) => repo.moderateThread(me!, m[1]!, b),
  ],
  [
    "PUT",
    /^\/api\/threads\/([^/]+)\/subscription$/,
    (m, b, me) => repo.setSubscription(me!, m[1]!, b["subscribed"]),
  ],
  [
    "PUT",
    /^\/api\/threads\/([^/]+)\/solution$/,
    (m, b, me) => repo.solveThread(me!, m[1]!, b["postId"]),
  ],
  [
    "POST",
    /^\/api\/threads\/([^/]+)\/posts$/,
    (m, b, me) => repo.createPost(me!, m[1]!, b["body"]),
  ],
  ["GET", /^\/api\/posts\/([^/]+)$/, (m, _b, me) => repo.getPost(m[1]!, me)],
  ["PATCH", /^\/api\/posts\/([^/]+)$/, (m, b, me) => repo.updatePost(me!, m[1]!, b["body"])],
  ["DELETE", /^\/api\/posts\/([^/]+)$/, (m, _b, me) => repo.deletePost(me!, m[1]!)],
  [
    "POST",
    /^\/api\/posts\/([^/]+)\/reactions$/,
    (m, b, me) => repo.toggleReaction(me!, m[1]!, b["emoji"]).pipe(Effect.map((r) => r.reactions)),
  ],
  [
    "POST",
    /^\/api\/posts\/([^/]+)\/report$/,
    (m, b, me) => repo.reportPost(me!, m[1]!, b["reason"]),
  ],
  ["GET", /^\/api\/me$/, (_m, _b, me) => (me ? repo.me(me) : Effect.succeed(null))],
  ["PATCH", /^\/api\/me\/settings$/, (_m, b, me) => repo.updateSettings(me!, b)],
  ["GET", /^\/api\/me\/export$/, (_m, _b, me) => repo.exportAccount(me!)],
  ["POST", /^\/api\/me\/delete$/, (_m, b, me) => repo.deleteAccount(me!, b["deleteContent"])],
  ["GET", /^\/api\/users$/, (_m, _b, _me, u) => repo.suggestUsers(u.searchParams.get("q") ?? "")],
  ["GET", /^\/api\/users\/([^/]+)$/, (m, _b, me) => repo.getUser(decodeURIComponent(m[1]!), me)],
  ["PUT", /^\/api\/users\/([^/]+)\/role$/, (m, b, me) => repo.setRole(me!, m[1]!, b["role"])],
  ["PUT", /^\/api\/users\/([^/]+)\/ban$/, (m, b, me) => repo.banUser(me!, m[1]!, b as never)],
  ["DELETE", /^\/api\/users\/([^/]+)\/ban$/, (m, _b, me) => repo.unbanUser(me!, m[1]!)],
  ["GET", /^\/api\/notifications$/, (_m, _b, me) => repo.listNotifications(me!)],
  [
    "POST",
    /^\/api\/notifications\/read$/,
    (_m, b, me) => repo.markNotificationsRead(me!, b["ids"]),
  ],
  ["GET", /^\/api\/reports$/, (_m, _b, me) => repo.listReports(me!)],
  ["POST", /^\/api\/reports\/([^/]+)\/resolve$/, (m, _b, me) => repo.resolveReport(me!, m[1]!)],
  ["GET", /^\/api\/admin\/stats$/, (_m, _b, me) => repo.stats(me!)],
  [
    "GET",
    /^\/api\/search$/,
    (_m, _b, _me, u) =>
      repo.search(u.searchParams.get("q") ?? "", {
        board: u.searchParams.get("board") ?? undefined,
        authorId: u.searchParams.get("author") ?? undefined,
        solved: u.searchParams.has("solved") ? u.searchParams.get("solved") === "true" : undefined,
        tag: u.searchParams.get("tag") ?? undefined,
      }),
  ],
];
const STATUS: Record<string, number> = {
  BadRequest: 400,
  Unauthorized: 401,
  Forbidden: 403,
  NotFound: 404,
  Conflict: 409,
};
const TYPES: Record<string, string> = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};

const readBody = async (req: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
};

await seed();

createServer(async (req, res) => {
  const url = new URL(req.url!, `http://localhost:${PORT}`);
  const json = (status: number, value: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(value === undefined ? "" : JSON.stringify(value));
  };
  const cookie = /(?:^|; )as=(\w+)/.exec(req.headers.cookie ?? "")?.[1];
  // Deleted accounts no longer exist.
  const me = cookie ? (users[cookie] ?? null) : null;
  const meExists = me
    ? await Effect.runPromise(
        repo.getUser(me.id, null).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        ),
      )
    : false;
  const viewer = meExists ? me : null;

  if (url.pathname === "/api/test/reset") {
    await seed();
    uploads.clear();
    return json(200, {});
  }
  if (url.pathname === "/api/test/login") {
    const as = url.searchParams.get("as") ?? "";
    res.writeHead(302, {
      "set-cookie": `as=${as}; Path=/`,
      location: url.searchParams.get("to") ?? "/",
    });
    return res.end();
  }
  if (url.pathname === "/api/auth/get-session") {
    return json(
      200,
      viewer ? { user: viewer, session: { id: "s", expiresAt: "2100-01-01" } } : null,
    );
  }
  if (url.pathname === "/api/auth/sign-out") {
    res.writeHead(200, { "set-cookie": "as=; Path=/; Max-Age=0" });
    return res.end("{}");
  }
  if (url.pathname === "/api/uploads" && req.method === "POST") {
    if (!viewer) return json(401, { message: "Sign in to upload images." });
    const key = `${viewer.id}/${crypto.randomUUID()}`;
    uploads.set(key, { type: req.headers["content-type"] ?? "", body: await readBody(req) });
    await Effect.runPromise(repo.recordUpload(viewer, key));
    return json(201, { url: `/api/uploads/${key}` });
  }
  if (url.pathname.startsWith("/api/uploads/")) {
    const file = uploads.get(url.pathname.slice("/api/uploads/".length));
    if (!file) return json(404, {});
    res.writeHead(200, { "content-type": file.type });
    return res.end(file.body);
  }
  if (url.pathname === "/feed.xml" || /^\/b\/([^/]+)\/feed\.xml$/.test(url.pathname)) {
    const slug = /^\/b\/([^/]+)\/feed\.xml$/.exec(url.pathname)?.[1];
    const result = await Effect.runPromise(
      repo.rssItems(slug).pipe(Effect.orElseSucceed(() => null)),
    );
    if (!result) {
      res.writeHead(404);
      return res.end("Not found");
    }
    res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
    return res.end(
      renderRss({
        title: result.board ? `${result.board.name} · Community` : "Community",
        description: result.board?.description || "Latest threads",
        siteUrl: `http://localhost:${PORT}`,
        feedUrl: url.href,
        linkUrl: result.board
          ? `http://localhost:${PORT}/b/${result.board.slug}`
          : `http://localhost:${PORT}`,
        items: result.items,
      }),
    );
  }
  if (url.pathname === "/api/unfurl" && req.method === "GET") {
    const parsed = parseGitHubUrl(url.searchParams.get("url") ?? "");
    if (!parsed) return json(404, { message: "No preview available." });
    return json(200, {
      kind: parsed.kind,
      url: parsed.canonical,
      owner: parsed.owner,
      repo: parsed.repo,
      title:
        parsed.kind === "repo"
          ? `${parsed.owner}/${parsed.repo}`
          : `${parsed.repo} #${parsed.number}`,
      description: "A community forum built with Effect and Angular.",
      language: parsed.kind === "repo" ? "TypeScript" : null,
      stars: parsed.kind === "repo" ? 42 : null,
      state: parsed.kind === "repo" ? null : "open",
      number: parsed.kind === "repo" ? null : parsed.number,
    });
  }
  if (url.pathname.startsWith("/api/")) {
    const raw = (await readBody(req)).toString();
    for (const [method, pattern, handler] of routes) {
      const match = pattern.exec(url.pathname);
      if (!match || method !== req.method) continue;
      const publicRead =
        method === "GET" && !/notifications|reports|admin|\/me\//.test(url.pathname);
      if (!viewer && !publicRead) return json(401, { message: "Sign in first." });
      const result = await Effect.runPromise(
        Effect.result(handler(match, raw ? JSON.parse(raw) : {}, viewer, url)),
      );
      if (Reflect.get(result, "_tag") === "Failure") {
        const failure = Reflect.get(result, "failure") as { message?: string };
        const tag = String(Reflect.get(failure, "_tag"));
        return json(STATUS[tag] ?? 500, { message: failure.message });
      }
      const success = Reflect.get(result, "success");
      if (success === undefined) {
        res.writeHead(204);
        return res.end();
      }
      return json(200, success);
    }
    return json(404, { message: "No such route." });
  }

  // Static files, falling back to the SPA's index.html.
  const file = new URL(`.${url.pathname}`, dist);
  const path = extname(url.pathname) && existsSync(file) ? file : new URL("index.html", dist);
  res.writeHead(200, {
    "content-type": TYPES[extname(path.pathname)] ?? "application/octet-stream",
  });
  res.end(readFileSync(path));
}).listen(PORT, () => console.log(`e2e server on http://localhost:${PORT}`));
