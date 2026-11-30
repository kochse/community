import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { Database } from "./database.ts";
import {
  Board,
  BoardWithThreads,
  CommunityApi,
  Conflict,
  NotFound,
  Post,
  Thread,
  ThreadWithPosts,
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
  created_at: string;
  last_post_at: string;
  post_count: number;
}
interface PostRow {
  id: string;
  thread_id: string;
  author: string;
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
    createdAt: r.created_at,
    lastPostAt: r.last_post_at,
    postCount: r.post_count,
  });
const toPost = (r: PostRow) =>
  new Post({
    id: r.id,
    threadId: r.thread_id,
    author: r.author,
    body: r.body,
    createdAt: r.created_at,
  });

const BOARD_SELECT = `SELECT b.*, (SELECT COUNT(*) FROM threads t WHERE t.board_id = b.id) AS thread_count FROM boards b`;

export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  { main: import.meta.url },
  Effect.gen(function* () {
    const db = yield* Cloudflare.D1.QueryDatabase(Database);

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
        .prepare(`SELECT * FROM threads WHERE id = ?`)
        .bind(id)
        .first<ThreadRow>()
        .pipe(
          Effect.flatMap((row) =>
            row
              ? Effect.succeed(toThread(row))
              : Effect.fail(new NotFound({ message: `Thread "${id}" not found` })),
          ),
        );

    const insertPost = (threadId: string, author: string, body: string) =>
      Effect.gen(function* () {
        const now = new Date().toISOString();
        const post = new Post({ id: crypto.randomUUID(), threadId, author, body, createdAt: now });
        yield* db.batch([
          db
            .prepare(
              `INSERT INTO posts (id, thread_id, author, body, created_at) VALUES (?, ?, ?, ?, ?)`,
            )
            .bind(post.id, threadId, author, body, now),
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
                `SELECT * FROM threads WHERE board_id = ? ORDER BY last_post_at DESC LIMIT 100`,
              )
              .bind(board.id)
              .all<ThreadRow>();
            return new BoardWithThreads({ board, threads: rows.results.map(toThread) });
          }),
        )
        .handle("create", ({ payload }) =>
          Effect.gen(function* () {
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
              .prepare(`SELECT * FROM posts WHERE thread_id = ? ORDER BY created_at`)
              .bind(thread.id)
              .all<PostRow>();
            return new ThreadWithPosts({
              board: toBoard(board!),
              thread,
              posts: posts.results.map(toPost),
            });
          }),
        )
        .handle("create", ({ params, payload }) =>
          Effect.gen(function* () {
            const board = yield* findBoard(params.slug);
            const now = new Date().toISOString();
            const id = crypto.randomUUID();
            yield* db
              .prepare(
                `INSERT INTO threads (id, board_id, title, author, created_at, last_post_at, post_count) VALUES (?, ?, ?, ?, ?, ?, 0)`,
              )
              .bind(id, board.id, payload.title, payload.author, now, now)
              .run();
            yield* insertPost(id, payload.author, payload.body);
            return yield* findThread(id);
          }),
        ),
    );

    const posts = HttpApiBuilder.group(CommunityApi, "posts", (h) =>
      h.handle("create", ({ params, payload }) =>
        Effect.gen(function* () {
          const thread = yield* findThread(params.id);
          return yield* insertPost(thread.id, payload.author, payload.body);
        }),
      ),
    );

    return {
      fetch: yield* HttpRouter.toHttpEffect(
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
      ),
    };
  }).pipe(Effect.provide(Cloudflare.D1.QueryDatabaseBinding)),
) {}
