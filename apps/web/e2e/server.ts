// End-to-end test server: the built SPA plus the real HTTP API (api.ts) over in-memory SQLite.
// Only the Cloudflare glue is replaced: sign-in is `GET /api/test/login?as=<user>` (a cookie
// instead of Better Auth), uploads live in memory, and live updates and push are off.
// Run `ng build` first; Playwright starts this via playwright.config.ts.
import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import { apiDocsHtml, apiPlatform, makeApiLayer, openApiSpec } from "../../api/src/api.ts";
import { type Auth, makeAuth } from "../../api/src/auth.ts";
import { ClientConfig } from "../../api/src/domain.ts";
import { renderRss } from "../../api/src/feed.ts";
import { type Actor, makeRepo } from "../../api/src/repo.ts";
import { parseGitHubUrl } from "../../api/src/unfurl.ts";
import { makeTestDb } from "../../api/test/sqlite-d1.ts";

const PORT = Number(process.env["PORT"] ?? 4321);
const dist = new URL("../dist/web/browser/", import.meta.url);

let db: ReturnType<typeof makeTestDb>;
let auth: Auth;
let users: Record<string, Actor>;
const uploads = new Map<string, { type: string; body: Buffer }>();
const repo = (lang: "en" | "de" = "en") =>
  makeRepo(db.d1, { adminEmails: new Set(["admin@example.com"]), lang });

/** Runs a seeding step; seed data is valid, so failures are bugs. */
const run = <A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(e as Effect.Effect<A>);

const seed = async () => {
  db = makeTestDb();
  auth = makeAuth({
    db: db.sqlite,
    secret: "e2e-test-secret-that-is-at-least-32-chars",
    googleClientId: "test",
    googleClientSecret: "test",
    rpID: "localhost",
    origin: `http://localhost:${PORT}`,
  });
  users = {
    admin: db.addUser("admin", "Ada Admin", "admin@example.com"),
    alice: db.addUser("alice", "Alice Smith"),
    bob: db.addUser("bob", "Bob Builder"),
    // Signed up but hasn't confirmed the house rules yet.
    newbie: db.addUser("newbie", "", "newbie@example.com", { onboarded: false }),
  };
  const r = repo();
  const { admin, alice, bob } = users as Record<string, Actor>;
  const rules = await run(
    r.createThread(admin!, "general", {
      title: "Welcome & community rules",
      body: "Be kind. **No spam.**",
    }),
  );
  await run(r.moderateThread(admin!, rules.id, { pinned: true }));
  const help = await run(
    r.createThread(alice!, "help", {
      title: "How do I deploy to Cloudflare?",
      body: "I ran `pnpm deploy` but get an auth error.",
      tags: ["deploy", "cloudflare"],
    }),
  );
  const answer = await run(
    r.createPost(bob!, help.id, "Run the profile setup first, @AliceSmith."),
  );
  await run(r.solveThread(alice!, help.id, answer.id));
  await run(r.toggleReaction(alice!, answer.id, "👍"));
  for (let i = 1; i <= 5; i++) {
    await run(
      r.createThread(i % 2 ? bob! : alice!, "general", {
        title: `Topic ${i}`,
        body: `Deploy notes number ${i}.`,
        tags: i % 2 ? ["notes"] : [],
      }),
    );
  }
  await run(
    r.createThread(bob!, "general", {
      title: "Where should we meet?",
      body: "Vote below.",
      poll: { question: "Which city?", options: ["Berlin", "Hamburg", "Munich"], multiple: false },
    }),
  );
  const show = await run(
    r.createThread(bob!, "showcase", { title: "My side project", body: "Look at this!" }),
  );
  const spam = await run(r.createPost(alice!, show.id, "Buy cheap stuff"));
  await run(r.reportPost(bob!, spam.id, "Spam"));
  await run(r.updatePost(alice!, spam.id, "Buy cheap stuff (edited)"));
  await run(r.startConversation(bob!, "alice", "Hi Alice, thanks for the help!"));
};

const sessionCookieFor = async (userId: string) => {
  const ctx = await auth.$context;
  const session = await ctx.internalAdapter.createSession(userId);
  const sig = createHmac("sha256", ctx.secret).update(session.token).digest("base64");
  const value = encodeURIComponent(`${session.token}.${sig}`);
  return `${ctx.authCookies.sessionToken.name}=${value}; Path=/; HttpOnly`;
};

const viewerFrom = async (cookie: string | null | undefined): Promise<Actor | null> => {
  const as = /(?:^|; )as=(\w+)/.exec(cookie ?? "")?.[1];
  const user = as ? users[as] : undefined;
  if (user) {
    // Deleted accounts no longer exist.
    const row = db.sqlite.prepare(`SELECT 1 FROM "user" WHERE id = ?`).get(user.id);
    return row ? user : null;
  }
  if (cookie?.includes("better-auth.session_token=")) {
    const session = await auth.api.getSession({
      headers: new Headers({ cookie, host: `localhost:${PORT}` }),
    });
    if (session?.user) return session.user satisfies Actor as Actor;
  }
  return null;
};

const { handler } = HttpRouter.toWebHandler(
  makeApiLayer({
    repo: (lang, hooks) =>
      Effect.sync(() =>
        makeRepo(db.d1, { adminEmails: new Set(["admin@example.com"]), lang, ...hooks }),
      ),
    viewer: (headers) => Effect.promise(() => viewerFrom(headers.get("cookie"))),
    allowWrite: () => Effect.succeed(true),
    verifyHuman: null,
    broadcast: () => Effect.void,
    deliverPush: () => Effect.void,
    deleteUserFiles: () => Effect.void,
    config: new ClientConfig({
      turnstileSiteKey: null,
      vapidPublicKey: null,
      emailEnabled: true,
      githubAuth: true,
      magicLinkAuth: false,
    }),
  }).pipe(Layer.provide([apiPlatform, FileSystem.layerNoop({})])),
  { disableLogger: true },
);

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
    res.end(JSON.stringify(value));
  };
  const viewer = await viewerFrom(req.headers.cookie);

  if (url.pathname === "/api/openapi.json") return json(200, openApiSpec());
  if (url.pathname === "/api/docs") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(apiDocsHtml);
  }
  if (url.pathname === "/api/test/reset") {
    await seed();
    uploads.clear();
    return json(200, {});
  }
  if (url.pathname === "/api/test/login") {
    const as = url.searchParams.get("as") ?? "";
    const cookies = [`as=${as}; Path=/`];
    const target = as ? users[as] : undefined;
    if (target) cookies.push(await sessionCookieFor(target.id));
    else cookies.push("better-auth.session_token=; Path=/; Max-Age=0");
    res.writeHead(302, {
      "set-cookie": cookies,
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
    res.writeHead(200, {
      "set-cookie": ["as=; Path=/; Max-Age=0", "better-auth.session_token=; Path=/; Max-Age=0"],
    });
    return res.end("{}");
  }
  if (url.pathname.startsWith("/api/auth/passkey/")) {
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
    }
    const response = await auth.handler(new Request(url, { method: req.method, headers, body }));
    const outHeaders: Record<string, string | string[]> = {};
    response.headers.forEach((v, k) => {
      if (k.toLowerCase() !== "set-cookie") outHeaders[k] = v;
    });
    const setCookies = response.headers.getSetCookie();
    if (setCookies.length > 0) outHeaders["set-cookie"] = setCookies;
    res.writeHead(response.status, outHeaders);
    return res.end(Buffer.from(await response.arrayBuffer()));
  }
  if (url.pathname === "/api/uploads" && req.method === "POST") {
    if (!viewer) return json(401, { message: "Please sign in first." });
    const key = `${viewer.id}/${crypto.randomUUID()}`;
    uploads.set(key, { type: req.headers["content-type"] ?? "", body: await readBody(req) });
    await run(repo().recordUpload(viewer, key));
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
      repo()
        .rssItems(slug)
        .pipe(Effect.orElseSucceed(() => null)),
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
  if (url.pathname.endsWith("/live")) return json(426, {});
  if (url.pathname.startsWith("/api/")) {
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
    const response = await handler(
      new Request(url, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: body?.length ? body : undefined,
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    return res.end(Buffer.from(await response.arrayBuffer()));
  }

  // Static files, falling back to the SPA's index.html.
  const file = new URL(`.${url.pathname}`, dist);
  const path = extname(url.pathname) && existsSync(file) ? file : new URL("index.html", dist);
  res.writeHead(200, {
    "content-type": TYPES[extname(path.pathname)] ?? "application/octet-stream",
  });
  res.end(readFileSync(path));
}).listen(PORT, () => console.log(`e2e server on http://localhost:${PORT}`));
