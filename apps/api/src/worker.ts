import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Redacted from "effect/Redacted";
import { type Auth, makeAuth } from "./auth.ts";
import { Database } from "./database.ts";
import { Avatars } from "./storage.ts";
import {
  Board,
  BoardWithThreads,
  CommunityApi,
  Conflict,
  NotFound,
  Post,
  Thread,
  ThreadWithPosts,
  Unauthorized,
} from "./domain.ts";

const HttpPlatformStub = Layer.succeed(HttpPlatform.HttpPlatform, {
  platform: "web",
  compression: {
    algorithms: new Set<HttpPlatform.CompressionAlgorithm>(),
    compressResponse: (response) => Effect.succeed(response),
  },
  fileResponse: () => Effect.die("HttpPlatform.fileResponse not supported"),
  fileWebResponse: () => Effect.die("HttpPlatform.fileWebResponse not supported"),
});

interface BoardRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  created_at: string;
  thread_count: number;
}
interface ThreadRow {
  id: string;
  board_id: string;
  title: string;
  author: string;
  author_image: string | null;
  created_at: string;
  last_post_at: string;
  post_count: number;
}
interface PostRow {
  id: string;
  thread_id: string;
  author: string;
  author_image: string | null;
  body: string;
  created_at: string;
}

const toBoard = (r: BoardRow) =>
  new Board({
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description,
    createdAt: r.created_at,
    threadCount: r.thread_count,
  });
const toThread = (r: ThreadRow) =>
  new Thread({
    id: r.id,
    boardId: r.board_id,
    title: r.title,
    author: r.author,
    authorImage: r.author_image,
    createdAt: r.created_at,
    lastPostAt: r.last_post_at,
    postCount: r.post_count,
  });
const toPost = (r: PostRow) =>
  new Post({
    id: r.id,
    threadId: r.thread_id,
    author: r.author,
    authorImage: r.author_image,
    body: r.body,
    createdAt: r.created_at,
  });

interface Author {
  id: string;
  name: string;
  image?: string | null;
}

const json = (status: number, body: unknown) =>
  HttpServerResponse.fromWeb(Response.json(body, { status }));

const THREAD_SELECT = `SELECT t.*, u.image AS author_image FROM threads t LEFT JOIN "user" u ON u.id = t.author_id`;

const BOARD_SELECT = `SELECT b.*, (SELECT COUNT(*) FROM threads t WHERE t.board_id = b.id) AS thread_count FROM boards b`;

export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  { main: import.meta.url },
  Effect.gen(function* () {
    const db = yield* Cloudflare.D1.QueryDatabase(Database);
    const avatars = yield* Cloudflare.R2.ReadWriteBucket(Avatars);

    // Secrets — read from `.env` / the environment at deploy time, bound as Worker secrets.
    const authSecret = yield* Config.Redacted("BETTER_AUTH_SECRET");
    const googleClientId = yield* Config.String("GOOGLE_CLIENT_ID");
    const googleClientSecret = yield* Config.Redacted("GOOGLE_CLIENT_SECRET");

    let authInstance: Auth | undefined;
    const getAuth = db.raw.pipe(
      Effect.map(
        (raw) =>
          (authInstance ??= makeAuth({
            db: raw,
            secret: Redacted.value(authSecret),
            googleClientId,
            googleClientSecret: Redacted.value(googleClientSecret),
          })),
      ),
    );

    /** The signed-in user, or `Unauthorized`. */
    const requireAuthor = (
      request: HttpServerRequest.HttpServerRequest,
      message = "Sign in to post.",
    ) =>
      Effect.gen(function* () {
        const betterAuth = yield* getAuth;
        const session = yield* Effect.promise(() =>
          betterAuth.api.getSession({ headers: new Headers(request.headers) }),
        );
        if (!session) {
          return yield* Effect.fail(new Unauthorized({ message }));
        }
        return session.user;
      });

    const findBoard = (slug: string) =>
      db
        .prepare(`${BOARD_SELECT} WHERE b.slug = ?`)
        .bind(slug)
        .first<BoardRow>()
        .pipe(
          Effect.flatMap((row) =>
            row
              ? Effect.succeed(toBoard(row))
              : Effect.fail(new NotFound({ message: `Board "${slug}" not found` })),
          ),
        );

    const findThread = (id: string) =>
      db
        .prepare(`${THREAD_SELECT} WHERE t.id = ?`)
        .bind(id)
        .first<ThreadRow>()
        .pipe(
          Effect.flatMap((row) =>
            row
              ? Effect.succeed(toThread(row))
              : Effect.fail(new NotFound({ message: `Thread "${id}" not found` })),
          ),
        );

    const insertPost = (threadId: string, author: Author, body: string) =>
      Effect.gen(function* () {
        const now = new Date().toISOString();
        const post = new Post({
          id: crypto.randomUUID(),
          threadId,
          author: author.name,
          authorImage: author.image ?? null,
          body,
          createdAt: now,
        });
        yield* db.batch([
          db
            .prepare(
              `INSERT INTO posts (id, thread_id, author, author_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .bind(post.id, threadId, author.name, author.id, body, now),
          db
            .prepare(
              `UPDATE threads SET post_count = post_count + 1, last_post_at = ? WHERE id = ?`,
            )
            .bind(now, threadId),
        ]);
        return post;
      });

    const boards = HttpApiBuilder.group(CommunityApi, "boards", (h) =>
      h
        .handle("list", () =>
          db
            .prepare(`${BOARD_SELECT} ORDER BY b.name`)
            .all<BoardRow>()
            .pipe(Effect.map((r) => r.results.map(toBoard))),
        )
        .handle("get", ({ params }) =>
          Effect.gen(function* () {
            const board = yield* findBoard(params.slug);
            const rows = yield* db
              .prepare(
                `${THREAD_SELECT} WHERE t.board_id = ? ORDER BY t.last_post_at DESC LIMIT 100`,
              )
              .bind(board.id)
              .all<ThreadRow>();
            return new BoardWithThreads({ board, threads: rows.results.map(toThread) });
          }),
        )
        .handle("create", ({ payload, request }) =>
          Effect.gen(function* () {
            yield* requireAuthor(request, "Sign in to create a board.");
            const existing = yield* db
              .prepare(`SELECT id FROM boards WHERE slug = ?`)
              .bind(payload.slug)
              .first();
            if (existing) {
              return yield* Effect.fail(
                new Conflict({ message: `Board "${payload.slug}" already exists` }),
              );
            }
            const board = new Board({
              id: crypto.randomUUID(),
              slug: payload.slug,
              name: payload.name,
              description: payload.description,
              createdAt: new Date().toISOString(),
              threadCount: 0,
            });
            yield* db
              .prepare(
                `INSERT INTO boards (id, slug, name, description, created_at) VALUES (?, ?, ?, ?, ?)`,
              )
              .bind(board.id, board.slug, board.name, board.description, board.createdAt)
              .run();
            return board;
          }),
        ),
    );

    const threads = HttpApiBuilder.group(CommunityApi, "threads", (h) =>
      h
        .handle("get", ({ params }) =>
          Effect.gen(function* () {
            const thread = yield* findThread(params.id);
            const board = yield* db
              .prepare(`${BOARD_SELECT} WHERE b.id = ?`)
              .bind(thread.boardId)
              .first<BoardRow>();
            const posts = yield* db
              .prepare(
                `SELECT p.*, u.image AS author_image FROM posts p LEFT JOIN "user" u ON u.id = p.author_id WHERE p.thread_id = ? ORDER BY p.created_at`,
              )
              .bind(thread.id)
              .all<PostRow>();
            return new ThreadWithPosts({
              board: toBoard(board!),
              thread,
              posts: posts.results.map(toPost),
            });
          }),
        )
        .handle("create", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const author = yield* requireAuthor(request);
            const board = yield* findBoard(params.slug);
            const now = new Date().toISOString();
            const id = crypto.randomUUID();
            yield* db
              .prepare(
                `INSERT INTO threads (id, board_id, title, author, author_id, created_at, last_post_at, post_count) VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
              )
              .bind(id, board.id, payload.title, author.name, author.id, now, now)
              .run();
            yield* insertPost(id, author, payload.body);
            return yield* findThread(id);
          }),
        ),
    );

    const posts = HttpApiBuilder.group(CommunityApi, "posts", (h) =>
      h.handle("create", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const author = yield* requireAuthor(request);
          const thread = yield* findThread(params.id);
          return yield* insertPost(thread.id, author, payload.body);
        }),
      ),
    );

    const api = yield* HttpRouter.toHttpEffect(
      HttpApiBuilder.layer(CommunityApi).pipe(
        Layer.provide([boards, threads, posts]),
        Layer.provide([Etag.layer, HttpPlatformStub, Path.layer]),
        Layer.provide(
          HttpRouter.cors({
            allowedOrigins: ["*"],
            allowedMethods: ["GET", "POST", "OPTIONS"],
            allowedHeaders: ["Content-Type"],
          }),
        ),
      ),
    );

    const AVATAR_PREFIX = "/api/avatars/";
    const AVATAR_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
    const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
    /** `POST /api/profile/avatar` — raw image body; stores it and points the user's image at it. */
    const uploadAvatar = (webRequest: Request) =>
      Effect.gen(function* () {
        const betterAuth = yield* getAuth;
        const session = yield* Effect.promise(() =>
          betterAuth.api.getSession({ headers: webRequest.headers }),
        );
        if (!session) return json(401, { message: "Sign in to change your picture." });

        const contentType = (webRequest.headers.get("content-type") ?? "").split(";")[0]!.trim();
        if (!AVATAR_TYPES.has(contentType)) {
          return json(415, { message: "Use a PNG, JPEG, WebP or GIF image." });
        }
        if (Number(webRequest.headers.get("content-length") ?? 0) > AVATAR_MAX_BYTES) {
          return json(413, { message: "Image must be 2 MB or smaller." });
        }
        const body = yield* Effect.promise(() => webRequest.arrayBuffer());
        if (body.byteLength === 0) return json(400, { message: "Empty upload." });
        if (body.byteLength > AVATAR_MAX_BYTES) {
          return json(413, { message: "Image must be 2 MB or smaller." });
        }

        const bucket = yield* avatars.raw;
        const key = `${session.user.id}/${crypto.randomUUID()}`;
        yield* Effect.promise(() => bucket.put(key, body, { httpMetadata: { contentType } }));
        const image = `${AVATAR_PREFIX}${key}`;
        yield* Effect.promise(() =>
          betterAuth.api.updateUser({ body: { image }, headers: webRequest.headers }),
        );

        // Drop the previous upload, if it was one of ours.
        const previous = session.user.image;
        if (previous?.startsWith(`${AVATAR_PREFIX}${session.user.id}/`)) {
          yield* Effect.promise(() => bucket.delete(previous.slice(AVATAR_PREFIX.length)));
        }
        return json(200, { image });
      });

    /** `GET /api/avatars/<userId>/<uuid>` — keys are never reused, so cache forever. */
    const serveAvatar = (key: string) =>
      Effect.gen(function* () {
        const bucket = yield* avatars.raw;
        const object = yield* Effect.promise(() => bucket.get(key));
        if (!object) return HttpServerResponse.fromWeb(new Response("Not found", { status: 404 }));
        return HttpServerResponse.fromWeb(
          new Response(object.body as unknown as ReadableStream, {
            headers: {
              "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
              "cache-control": "public, max-age=31536000, immutable",
              etag: object.httpEtag,
              "x-content-type-options": "nosniff",
            },
          }),
        );
      });

    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const { pathname } = new URL(request.url, "http://localhost");
        if (pathname === "/api/auth" || pathname.startsWith("/api/auth/")) {
          const betterAuth = yield* getAuth;
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(Effect.orDie);
          const response = yield* Effect.promise(() => betterAuth.handler(webRequest));
          return HttpServerResponse.fromWeb(response);
        }
        if (pathname === "/api/profile/avatar" && request.method === "POST") {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(Effect.orDie);
          return yield* uploadAvatar(webRequest);
        }
        if (pathname.startsWith(AVATAR_PREFIX) && request.method === "GET") {
          return yield* serveAvatar(pathname.slice(AVATAR_PREFIX.length));
        }
        return yield* api;
      }),
    };
  }).pipe(
    Effect.provide(
      Layer.mergeAll(Cloudflare.D1.QueryDatabaseBinding, Cloudflare.R2.ReadWriteBucketBinding),
    ),
  ),
) {}
