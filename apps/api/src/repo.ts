/**
 * Data access and permission rules over D1, independent of the Worker runtime so it can be
 * tested against plain SQLite (see `apps/api/test`).
 */
import * as Effect from "effect/Effect";
import {
  BadRequest,
  Board,
  BoardWithThreads,
  Conflict,
  Forbidden,
  Me,
  NotFound,
  Notification,
  Post,
  PostRef,
  PublicUser,
  Reaction,
  Report,
  type Role,
  Thread,
  ThreadWithPosts,
  Unauthorized,
  UserProfile,
} from "./domain.ts";

/** The subset of the Cloudflare `D1Database` binding used here. */
export interface D1Like {
  prepare(query: string): D1StatementLike;
  batch(statements: D1StatementLike[]): Promise<unknown[]>;
}
export interface D1StatementLike {
  bind(...values: unknown[]): D1StatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta: { changes?: number } }>;
}

/** The signed-in user making a request. */
export interface Actor {
  id: string;
  name: string;
  email: string;
  image?: string | null;
}

export const THREADS_PER_PAGE = 30;
export const POSTS_PER_PAGE = 50;

/** `@handle` mentions: a user's name with whitespace removed. */
export const handleOf = (name: string) => name.replace(/\s+/g, "");
const MENTION = /(?:^|[^\p{L}\p{N}_@])@([\p{L}\p{N}_.-]{2,40})/gu;
export const extractMentions = (body: string): string[] => {
  // Ignore code: fenced blocks and inline spans.
  const text = body.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ");
  const handles = new Set<string>();
  for (const m of text.matchAll(MENTION)) handles.add(m[1]!.replace(/[.-]+$/, ""));
  return [...handles].slice(0, 10);
};

/** Turns free text into an FTS5 query: every word must match, as a prefix. */
export const toFtsQuery = (q: string): string | null => {
  const words = q.match(/[\p{L}\p{N}_]+/gu)?.slice(0, 8) ?? [];
  return words.length ? words.map((w) => `"${w}"*`).join(" ") : null;
};

const encodeCursor = (...parts: string[]) =>
  btoa(parts.join("\n")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const decodeCursor = (cursor: string | undefined, parts: number) =>
  Effect.gen(function* () {
    if (cursor === undefined) return null;
    try {
      const raw = atob(cursor.replaceAll("-", "+").replaceAll("_", "/")).split("\n");
      if (raw.length === parts) return raw;
    } catch {
      // fall through
    }
    return yield* Effect.fail(new BadRequest({ message: "Invalid cursor." }));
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
  author_id: string | null;
  author: string;
  author_image: string | null;
  created_at: string;
  last_post_at: string;
  post_count: number;
  pinned: number;
  locked: number;
  solved_post_id: string | null;
  last_read_at: string | null;
}
interface PostRow {
  id: string;
  thread_id: string;
  author_id: string | null;
  author: string;
  author_image: string | null;
  body: string;
  created_at: string;
  edited_at: string | null;
}
interface PostRefRow {
  post_id: string;
  thread_id: string;
  thread_title: string;
  board_slug: string;
  board_name: string;
  author_id: string | null;
  author: string;
  author_image: string | null;
  excerpt: string;
  created_at: string;
}
interface UserRow {
  id: string;
  name: string;
  email: string;
  image: string | null;
  createdAt: string | number;
  role: string | null;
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
    authorId: r.author_id,
    author: r.author,
    authorImage: r.author_image,
    createdAt: r.created_at,
    lastPostAt: r.last_post_at,
    postCount: r.post_count,
    pinned: r.pinned === 1,
    locked: r.locked === 1,
    solvedPostId: r.solved_post_id,
    lastReadAt: r.last_read_at,
  });
const toPostRef = (r: PostRefRow) =>
  new PostRef({
    postId: r.post_id,
    threadId: r.thread_id,
    threadTitle: r.thread_title,
    boardSlug: r.board_slug,
    boardName: r.board_name,
    authorId: r.author_id,
    author: r.author,
    authorImage: r.author_image,
    excerpt: r.excerpt,
    createdAt: r.created_at,
  });
const toIso = (value: string | number) =>
  typeof value === "number" ? new Date(value).toISOString() : new Date(value).toISOString();

const BOARD_SELECT = `SELECT b.*, (SELECT COUNT(*) FROM threads t WHERE t.board_id = b.id) AS thread_count FROM boards b`;

/** Threads, with the viewer's read state. The first bound parameter is the viewer id (or null). */
const THREAD_SELECT = `SELECT t.id, t.board_id, t.title, t.author_id, COALESCE(u.name, t.author) AS author,
  u.image AS author_image, t.created_at, t.last_post_at, t.post_count, t.pinned, t.locked,
  t.solved_post_id, r.last_read_at
  FROM threads t
  LEFT JOIN "user" u ON u.id = t.author_id
  LEFT JOIN thread_reads r ON r.thread_id = t.id AND r.user_id = ?`;

const POST_SELECT = `SELECT p.id, p.thread_id, p.author_id, COALESCE(u.name, p.author) AS author,
  u.image AS author_image, p.body, p.created_at, p.edited_at
  FROM posts p LEFT JOIN "user" u ON u.id = p.author_id`;

/** Posts out of context; `excerpt` is supplied by the caller as an SQL expression. */
const postRefSelect = (excerpt: string) => `SELECT p.id AS post_id, t.id AS thread_id,
  t.title AS thread_title, b.slug AS board_slug, b.name AS board_name, p.author_id,
  COALESCE(u.name, p.author) AS author, u.image AS author_image, ${excerpt} AS excerpt,
  p.created_at
  FROM posts p
  JOIN threads t ON t.id = p.thread_id
  JOIN boards b ON b.id = t.board_id
  LEFT JOIN "user" u ON u.id = p.author_id`;

const USER_SELECT = `SELECT u.id, u.name, u.email, u.image, u.createdAt, r.role
  FROM "user" u LEFT JOIN user_roles r ON r.user_id = u.id`;

export interface RepoOptions {
  /** Lower-cased emails of administrators. */
  adminEmails: ReadonlySet<string>;
  now?: () => string;
  newId?: () => string;
}

const q = <A>(f: () => Promise<A>) => Effect.promise(f);

export const makeRepo = (db: D1Like, options: RepoOptions) => {
  const now = options.now ?? (() => new Date().toISOString());
  const newId = options.newId ?? (() => crypto.randomUUID());

  const all = <T>(sql: string, ...params: unknown[]) =>
    q(() =>
      db
        .prepare(sql)
        .bind(...params)
        .all<T>(),
    ).pipe(Effect.map((r) => r.results));
  const first = <T>(sql: string, ...params: unknown[]) =>
    q(() =>
      db
        .prepare(sql)
        .bind(...params)
        .first<T>(),
    );
  const run = (sql: string, ...params: unknown[]) =>
    q(() =>
      db
        .prepare(sql)
        .bind(...params)
        .run(),
    ).pipe(Effect.map((r) => r.meta.changes ?? 0));
  const stmt = (sql: string, ...params: unknown[]) => db.prepare(sql).bind(...params);
  const batch = (statements: D1StatementLike[]) => q(() => db.batch(statements));

  const roleFor = (email: string, stored: string | null): Role =>
    options.adminEmails.has(email.toLowerCase())
      ? "admin"
      : stored === "moderator"
        ? "moderator"
        : "member";

  const roleOf = (actor: Actor) =>
    first<{ role: string }>(`SELECT role FROM user_roles WHERE user_id = ?`, actor.id).pipe(
      Effect.map((row) => roleFor(actor.email, row?.role ?? null)),
    );
  const isModerator = (actor: Actor) =>
    roleOf(actor).pipe(Effect.map((role) => role === "admin" || role === "moderator"));

  const requireModerator = (actor: Actor) =>
    Effect.gen(function* () {
      if (!(yield* isModerator(actor))) {
        return yield* Effect.fail(new Forbidden({ message: "Only moderators can do that." }));
      }
    });

  /** The author of something, or a moderator. */
  const requireOwnerOrModerator = (actor: Actor, authorId: string | null, what: string) =>
    Effect.gen(function* () {
      if (authorId !== null && authorId === actor.id) return;
      if (yield* isModerator(actor)) return;
      return yield* Effect.fail(
        new Forbidden({ message: `You can only change your own ${what}.` }),
      );
    });

  const toPublicUser = (r: UserRow) =>
    new PublicUser({
      id: r.id,
      name: r.name,
      handle: handleOf(r.name),
      image: r.image,
      role: roleFor(r.email, r.role),
      createdAt: toIso(r.createdAt),
    });

  // --- Boards ---

  const findBoard = (slug: string) =>
    first<BoardRow>(`${BOARD_SELECT} WHERE b.slug = ?`, slug).pipe(
      Effect.flatMap((row) =>
        row
          ? Effect.succeed(toBoard(row))
          : Effect.fail(new NotFound({ message: `Board "${slug}" not found` })),
      ),
    );

  const listBoards = () =>
    all<BoardRow>(`${BOARD_SELECT} ORDER BY b.name`).pipe(Effect.map((rows) => rows.map(toBoard)));

  const getBoard = (slug: string, viewer: Actor | null, cursor?: string) =>
    Effect.gen(function* () {
      const board = yield* findBoard(slug);
      const after = yield* decodeCursor(cursor, 2);
      const viewerId = viewer?.id ?? null;
      const pinned = after
        ? []
        : yield* all<ThreadRow>(
            `${THREAD_SELECT} WHERE t.board_id = ? AND t.pinned = 1 ORDER BY t.last_post_at DESC, t.id DESC`,
            viewerId,
            board.id,
          );
      const rows = after
        ? yield* all<ThreadRow>(
            `${THREAD_SELECT} WHERE t.board_id = ? AND t.pinned = 0
               AND (t.last_post_at < ? OR (t.last_post_at = ? AND t.id < ?))
             ORDER BY t.last_post_at DESC, t.id DESC LIMIT ?`,
            viewerId,
            board.id,
            after[0],
            after[0],
            after[1],
            THREADS_PER_PAGE + 1,
          )
        : yield* all<ThreadRow>(
            `${THREAD_SELECT} WHERE t.board_id = ? AND t.pinned = 0
             ORDER BY t.last_post_at DESC, t.id DESC LIMIT ?`,
            viewerId,
            board.id,
            THREADS_PER_PAGE + 1,
          );
      const page = rows.slice(0, THREADS_PER_PAGE);
      const last = page.at(-1);
      return new BoardWithThreads({
        board,
        pinned: pinned.map(toThread),
        threads: page.map(toThread),
        nextCursor:
          rows.length > THREADS_PER_PAGE && last ? encodeCursor(last.last_post_at, last.id) : null,
      });
    });

  const createBoard = (actor: Actor, input: { slug: string; name: string; description: string }) =>
    Effect.gen(function* () {
      if ((yield* roleOf(actor)) !== "admin") {
        return yield* Effect.fail(new Forbidden({ message: "Only admins can create boards." }));
      }
      const existing = yield* first(`SELECT id FROM boards WHERE slug = ?`, input.slug);
      if (existing) {
        return yield* Effect.fail(
          new Conflict({ message: `Board "${input.slug}" already exists` }),
        );
      }
      const board = new Board({
        id: newId(),
        slug: input.slug,
        name: input.name,
        description: input.description,
        createdAt: now(),
        threadCount: 0,
      });
      yield* run(
        `INSERT INTO boards (id, slug, name, description, created_at) VALUES (?, ?, ?, ?, ?)`,
        board.id,
        board.slug,
        board.name,
        board.description,
        board.createdAt,
      );
      return board;
    });

  // --- Threads ---

  const findThread = (id: string, viewer: Actor | null = null) =>
    first<ThreadRow>(`${THREAD_SELECT} WHERE t.id = ?`, viewer?.id ?? null, id).pipe(
      Effect.flatMap((row) =>
        row
          ? Effect.succeed(toThread(row))
          : Effect.fail(new NotFound({ message: `Thread "${id}" not found` })),
      ),
    );

  const reactionsFor = (postIds: readonly string[], viewer: Actor | null) =>
    Effect.gen(function* () {
      const byPost = new Map<string, Reaction[]>();
      if (postIds.length === 0) return byPost;
      const rows = yield* all<{ post_id: string; emoji: string; count: number; mine: number }>(
        `SELECT post_id, emoji, COUNT(*) AS count, MAX(user_id = ?) AS mine
         FROM reactions WHERE post_id IN (${postIds.map(() => "?").join(", ")})
         GROUP BY post_id, emoji ORDER BY MIN(created_at)`,
        viewer?.id ?? null,
        ...postIds,
      );
      for (const r of rows) {
        const list = byPost.get(r.post_id) ?? [];
        list.push(new Reaction({ emoji: r.emoji, count: r.count, mine: r.mine === 1 }));
        byPost.set(r.post_id, list);
      }
      return byPost;
    });

  const toPosts = (rows: readonly PostRow[], viewer: Actor | null) =>
    reactionsFor(
      rows.map((r) => r.id),
      viewer,
    ).pipe(
      Effect.map((reactions) =>
        rows.map(
          (r) =>
            new Post({
              id: r.id,
              threadId: r.thread_id,
              authorId: r.author_id,
              author: r.author,
              authorImage: r.author_image,
              body: r.body,
              createdAt: r.created_at,
              editedAt: r.edited_at,
              reactions: reactions.get(r.id) ?? [],
            }),
        ),
      ),
    );

  const findPostRow = (id: string) =>
    first<PostRow>(`${POST_SELECT} WHERE p.id = ?`, id).pipe(
      Effect.flatMap((row) =>
        row
          ? Effect.succeed(row)
          : Effect.fail(new NotFound({ message: `Post "${id}" not found` })),
      ),
    );

  const getPost = (id: string, viewer: Actor | null) =>
    findPostRow(id).pipe(
      Effect.flatMap((row) => toPosts([row], viewer)),
      Effect.map((posts) => posts[0]!),
    );

  /** A thread page. Viewing it marks the thread (and its notifications) read for the viewer. */
  const getThread = (id: string, viewer: Actor | null, cursor?: string) =>
    Effect.gen(function* () {
      const thread = yield* findThread(id, viewer);
      const after = yield* decodeCursor(cursor, 2);
      const board = yield* first<BoardRow>(`${BOARD_SELECT} WHERE b.id = ?`, thread.boardId);
      const rows = after
        ? yield* all<PostRow>(
            `${POST_SELECT} WHERE p.thread_id = ?
               AND (p.created_at > ? OR (p.created_at = ? AND p.id > ?))
             ORDER BY p.created_at, p.id LIMIT ?`,
            thread.id,
            after[0],
            after[0],
            after[1],
            POSTS_PER_PAGE + 1,
          )
        : yield* all<PostRow>(
            `${POST_SELECT} WHERE p.thread_id = ? ORDER BY p.created_at, p.id LIMIT ?`,
            thread.id,
            POSTS_PER_PAGE + 1,
          );
      const page = rows.slice(0, POSTS_PER_PAGE);
      const last = page.at(-1);
      if (viewer) yield* markThreadRead(viewer, thread);
      return new ThreadWithPosts({
        board: toBoard(board!),
        thread,
        posts: yield* toPosts(page, viewer),
        nextCursor:
          rows.length > POSTS_PER_PAGE && last ? encodeCursor(last.created_at, last.id) : null,
      });
    });

  const markThreadRead = (viewer: Actor, thread: Thread) =>
    batch([
      stmt(
        `INSERT INTO thread_reads (user_id, thread_id, last_read_at) VALUES (?, ?, ?)
         ON CONFLICT (user_id, thread_id) DO UPDATE SET last_read_at = excluded.last_read_at
         WHERE excluded.last_read_at > thread_reads.last_read_at`,
        viewer.id,
        thread.id,
        thread.lastPostAt,
      ),
      stmt(
        `UPDATE notifications SET read_at = ? WHERE user_id = ? AND thread_id = ? AND read_at IS NULL`,
        now(),
        viewer.id,
        thread.id,
      ),
    ]);

  const createThread = (actor: Actor, slug: string, input: { title: string; body: string }) =>
    Effect.gen(function* () {
      const board = yield* findBoard(slug);
      const id = newId();
      const at = now();
      yield* run(
        `INSERT INTO threads (id, board_id, title, author, author_id, created_at, last_post_at, post_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
        id,
        board.id,
        input.title,
        actor.name,
        actor.id,
        at,
        at,
      );
      yield* insertPost(actor, id, input.body, input.title, at);
      return yield* findThread(id, actor);
    });

  const updateThread = (actor: Actor, id: string, input: { title: string }) =>
    Effect.gen(function* () {
      const thread = yield* findThread(id);
      yield* requireOwnerOrModerator(actor, thread.authorId, "threads");
      const firstPost = yield* first<{ id: string }>(
        `SELECT id FROM posts WHERE thread_id = ? ORDER BY created_at, id LIMIT 1`,
        id,
      );
      yield* batch([
        stmt(`UPDATE threads SET title = ? WHERE id = ?`, input.title, id),
        ...(firstPost
          ? [stmt(`UPDATE search_fts SET title = ? WHERE post_id = ?`, input.title, firstPost.id)]
          : []),
      ]);
      return yield* findThread(id, actor);
    });

  const deleteThread = (actor: Actor, id: string) =>
    Effect.gen(function* () {
      const thread = yield* findThread(id);
      yield* requireOwnerOrModerator(actor, thread.authorId, "threads");
      yield* batch([
        stmt(
          `DELETE FROM search_fts WHERE post_id IN (SELECT id FROM posts WHERE thread_id = ?)`,
          id,
        ),
        stmt(`DELETE FROM threads WHERE id = ?`, id),
      ]);
    });

  const moderateThread = (
    actor: Actor,
    id: string,
    input: { pinned?: boolean; locked?: boolean },
  ) =>
    Effect.gen(function* () {
      yield* findThread(id);
      yield* requireModerator(actor);
      if (input.pinned !== undefined) {
        yield* run(`UPDATE threads SET pinned = ? WHERE id = ?`, input.pinned ? 1 : 0, id);
      }
      if (input.locked !== undefined) {
        yield* run(`UPDATE threads SET locked = ? WHERE id = ?`, input.locked ? 1 : 0, id);
      }
      return yield* findThread(id, actor);
    });

  /** Marks a reply as the answer (or clears it). Thread author or moderators. */
  const solveThread = (actor: Actor, id: string, postId: string | null) =>
    Effect.gen(function* () {
      const thread = yield* findThread(id);
      yield* requireOwnerOrModerator(actor, thread.authorId, "threads");
      if (postId !== null) {
        const post = yield* first(
          `SELECT id FROM posts WHERE id = ? AND thread_id = ?`,
          postId,
          id,
        );
        if (!post) {
          return yield* Effect.fail(
            new BadRequest({ message: "That post is not in this thread." }),
          );
        }
      }
      yield* run(`UPDATE threads SET solved_post_id = ? WHERE id = ?`, postId, id);
      return yield* findThread(id, actor);
    });

  // --- Posts ---

  /** Inserts a post (and its search entry), bumps the thread, and notifies people. */
  const insertPost = (actor: Actor, threadId: string, body: string, searchTitle = "", at = now()) =>
    Effect.gen(function* () {
      const id = newId();
      yield* batch([
        stmt(
          `INSERT INTO posts (id, thread_id, author, author_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
          id,
          threadId,
          actor.name,
          actor.id,
          body,
          at,
        ),
        stmt(
          `UPDATE threads SET post_count = post_count + 1, last_post_at = ? WHERE id = ?`,
          at,
          threadId,
        ),
        stmt(
          `INSERT INTO search_fts (post_id, title, body) VALUES (?, ?, ?)`,
          id,
          searchTitle,
          body,
        ),
        stmt(
          `INSERT INTO thread_reads (user_id, thread_id, last_read_at) VALUES (?, ?, ?)
           ON CONFLICT (user_id, thread_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
          actor.id,
          threadId,
          at,
        ),
      ]);
      yield* notify(actor, threadId, id, body, at);
      return id;
    });

  const notify = (actor: Actor, threadId: string, postId: string, body: string, at: string) =>
    Effect.gen(function* () {
      const recipients = new Map<string, "mention" | "reply">();
      const handles = extractMentions(body);
      if (handles.length) {
        const mentioned = yield* all<{ id: string }>(
          `SELECT id FROM "user" WHERE REPLACE(name, ' ', '') COLLATE NOCASE IN (${handles.map(() => "?").join(", ")})`,
          ...handles,
        );
        for (const u of mentioned) recipients.set(u.id, "mention");
      }
      const thread = yield* first<{ author_id: string | null }>(
        `SELECT author_id FROM threads WHERE id = ?`,
        threadId,
      );
      if (thread?.author_id && !recipients.has(thread.author_id)) {
        recipients.set(thread.author_id, "reply");
      }
      recipients.delete(actor.id);
      if (recipients.size === 0) return;
      yield* batch(
        [...recipients].map(([userId, kind]) =>
          stmt(
            `INSERT INTO notifications (id, user_id, kind, actor_id, thread_id, post_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            newId(),
            userId,
            kind,
            actor.id,
            threadId,
            postId,
            at,
          ),
        ),
      );
    });

  const createPost = (actor: Actor, threadId: string, body: string) =>
    Effect.gen(function* () {
      const thread = yield* findThread(threadId);
      if (thread.locked && !(yield* isModerator(actor))) {
        return yield* Effect.fail(new Forbidden({ message: "This thread is locked." }));
      }
      const id = yield* insertPost(actor, threadId, body);
      return yield* getPost(id, actor);
    });

  const updatePost = (actor: Actor, id: string, body: string) =>
    Effect.gen(function* () {
      const post = yield* findPostRow(id);
      yield* requireOwnerOrModerator(actor, post.author_id, "posts");
      yield* batch([
        stmt(`UPDATE posts SET body = ?, edited_at = ? WHERE id = ?`, body, now(), id),
        stmt(`UPDATE search_fts SET body = ? WHERE post_id = ?`, body, id),
      ]);
      return yield* getPost(id, actor);
    });

  /** Deletes a reply. The opening post can't be deleted on its own; delete the thread instead. */
  const deletePost = (actor: Actor, id: string) =>
    Effect.gen(function* () {
      const post = yield* findPostRow(id);
      yield* requireOwnerOrModerator(actor, post.author_id, "posts");
      const opening = yield* first<{ id: string }>(
        `SELECT id FROM posts WHERE thread_id = ? ORDER BY created_at, id LIMIT 1`,
        post.thread_id,
      );
      if (opening?.id === id) {
        return yield* Effect.fail(
          new BadRequest({ message: "Delete the thread to remove its opening post." }),
        );
      }
      yield* batch([
        stmt(`DELETE FROM search_fts WHERE post_id = ?`, id),
        stmt(`DELETE FROM posts WHERE id = ?`, id),
        stmt(
          `UPDATE threads SET post_count = post_count - 1,
             last_post_at = COALESCE((SELECT MAX(created_at) FROM posts WHERE thread_id = threads.id), created_at)
           WHERE id = ?`,
          post.thread_id,
        ),
      ]);
      return post.thread_id;
    });

  /** Toggles the actor's reaction; returns the post's reactions afterwards. */
  const toggleReaction = (actor: Actor, postId: string, emoji: string) =>
    Effect.gen(function* () {
      const post = yield* findPostRow(postId);
      const removed = yield* run(
        `DELETE FROM reactions WHERE post_id = ? AND user_id = ? AND emoji = ?`,
        postId,
        actor.id,
        emoji,
      );
      if (removed === 0) {
        yield* run(
          `INSERT INTO reactions (post_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)`,
          postId,
          actor.id,
          emoji,
          now(),
        );
      }
      const reactions = yield* reactionsFor([postId], actor);
      return { threadId: post.thread_id, reactions: reactions.get(postId) ?? [] };
    });

  // --- Reports ---

  const reportPost = (actor: Actor, postId: string, reason: string) =>
    Effect.gen(function* () {
      yield* findPostRow(postId);
      yield* run(
        `INSERT INTO reports (id, post_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?)`,
        newId(),
        postId,
        actor.id,
        reason,
        now(),
      );
    });

  const listReports = (actor: Actor) =>
    Effect.gen(function* () {
      yield* requireModerator(actor);
      const rows = yield* all<
        PostRefRow & {
          id: string;
          reason: string;
          reported_at: string;
          reporter_id: string;
          reporter_name: string;
        }
      >(
        `SELECT r.id, r.reason, r.created_at AS reported_at, r.reporter_id, ru.name AS reporter_name, ref.*
         FROM reports r
         JOIN "user" ru ON ru.id = r.reporter_id
         JOIN (${postRefSelect("SUBSTR(p.body, 1, 300)")}) ref ON ref.post_id = r.post_id
         WHERE r.resolved_at IS NULL
         ORDER BY r.created_at`,
      );
      return rows.map(
        (r) =>
          new Report({
            id: r.id,
            reason: r.reason,
            createdAt: r.reported_at,
            reporterId: r.reporter_id,
            reporterName: r.reporter_name,
            post: toPostRef(r),
          }),
      );
    });

  const resolveReport = (actor: Actor, id: string) =>
    Effect.gen(function* () {
      yield* requireModerator(actor);
      const changed = yield* run(
        `UPDATE reports SET resolved_at = ?, resolved_by = ? WHERE id = ? AND resolved_at IS NULL`,
        now(),
        actor.id,
        id,
      );
      if (changed === 0) {
        return yield* Effect.fail(new NotFound({ message: "No open report with that id." }));
      }
    });

  // --- Users ---

  const me = (actor: Actor) =>
    Effect.gen(function* () {
      const role = yield* roleOf(actor);
      const unread = yield* first<{ n: number }>(
        `SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL`,
        actor.id,
      );
      return new Me({
        id: actor.id,
        name: actor.name,
        email: actor.email,
        image: actor.image ?? null,
        role,
        unreadNotifications: unread?.n ?? 0,
      });
    });

  const findUser = (id: string) =>
    first<UserRow>(`${USER_SELECT} WHERE u.id = ?`, id).pipe(
      Effect.flatMap((row) =>
        row ? Effect.succeed(row) : Effect.fail(new NotFound({ message: "User not found." })),
      ),
    );

  const getUser = (id: string, viewer: Actor | null) =>
    Effect.gen(function* () {
      const user = yield* findUser(id);
      const counts = yield* first<{ threads: number; posts: number }>(
        `SELECT (SELECT COUNT(*) FROM threads WHERE author_id = ?) AS threads,
                (SELECT COUNT(*) FROM posts WHERE author_id = ?) AS posts`,
        id,
        id,
      );
      const threads = yield* all<ThreadRow>(
        `${THREAD_SELECT} WHERE t.author_id = ? ORDER BY t.created_at DESC LIMIT 20`,
        viewer?.id ?? null,
        id,
      );
      const posts = yield* all<PostRefRow>(
        `${postRefSelect("SUBSTR(p.body, 1, 200)")} WHERE p.author_id = ? ORDER BY p.created_at DESC LIMIT 20`,
        id,
      );
      return new UserProfile({
        user: toPublicUser(user),
        threadCount: counts?.threads ?? 0,
        postCount: counts?.posts ?? 0,
        threads: threads.map(toThread),
        posts: posts.map(toPostRef),
      });
    });

  /** Mention autocomplete: users whose name or handle starts with `query`. */
  const suggestUsers = (query: string) =>
    Effect.gen(function* () {
      const term = query.trim().replace(/^@/, "");
      if (!term) return [];
      const like = `${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const rows = yield* all<UserRow>(
        `${USER_SELECT} WHERE u.name LIKE ? ESCAPE '\\' OR REPLACE(u.name, ' ', '') LIKE ? ESCAPE '\\'
         ORDER BY u.name LIMIT 8`,
        like,
        like,
      );
      return rows.map(toPublicUser);
    });

  const setRole = (actor: Actor, userId: string, role: "member" | "moderator") =>
    Effect.gen(function* () {
      if ((yield* roleOf(actor)) !== "admin") {
        return yield* Effect.fail(new Forbidden({ message: "Only admins can change roles." }));
      }
      const user = yield* findUser(userId);
      if (options.adminEmails.has(user.email.toLowerCase())) {
        return yield* Effect.fail(
          new BadRequest({ message: "Admins are set with ADMIN_EMAILS, not here." }),
        );
      }
      if (role === "moderator") {
        yield* run(
          `INSERT INTO user_roles (user_id, role) VALUES (?, 'moderator')
           ON CONFLICT (user_id) DO UPDATE SET role = excluded.role`,
          userId,
        );
      } else {
        yield* run(`DELETE FROM user_roles WHERE user_id = ?`, userId);
      }
      return toPublicUser(yield* findUser(userId));
    });

  // --- Notifications ---

  const listNotifications = (actor: Actor) =>
    all<{
      id: string;
      kind: "mention" | "reply";
      actor_id: string | null;
      actor_name: string | null;
      actor_image: string | null;
      thread_id: string;
      thread_title: string;
      post_id: string | null;
      created_at: string;
      read_at: string | null;
    }>(
      `SELECT n.id, n.kind, n.actor_id, a.name AS actor_name, a.image AS actor_image, n.thread_id,
         t.title AS thread_title, n.post_id, n.created_at, n.read_at
       FROM notifications n
       JOIN threads t ON t.id = n.thread_id
       LEFT JOIN "user" a ON a.id = n.actor_id
       WHERE n.user_id = ?
       ORDER BY n.created_at DESC LIMIT 50`,
      actor.id,
    ).pipe(
      Effect.map((rows) =>
        rows.map(
          (r) =>
            new Notification({
              id: r.id,
              kind: r.kind,
              actorId: r.actor_id,
              actorName: r.actor_name,
              actorImage: r.actor_image,
              threadId: r.thread_id,
              threadTitle: r.thread_title,
              postId: r.post_id,
              createdAt: r.created_at,
              readAt: r.read_at,
            }),
        ),
      ),
    );

  const markNotificationsRead = (actor: Actor, ids?: readonly string[]) =>
    Effect.gen(function* () {
      if (ids === undefined) {
        yield* run(
          `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL`,
          now(),
          actor.id,
        );
      } else if (ids.length > 0) {
        yield* run(
          `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL
           AND id IN (${ids.map(() => "?").join(", ")})`,
          now(),
          actor.id,
          ...ids.slice(0, 50),
        );
      }
    });

  // --- Search ---

  const search = (query: string) =>
    Effect.gen(function* () {
      const match = toFtsQuery(query);
      if (!match) return [];
      const rows = yield* all<PostRefRow>(
        `${postRefSelect("s.excerpt")}
         JOIN (
           SELECT post_id, rank,
             snippet(search_fts, 2, char(2), char(3), '…', 24) AS excerpt
           FROM search_fts WHERE search_fts MATCH ? ORDER BY rank LIMIT 30
         ) s ON s.post_id = p.id
         ORDER BY s.rank`,
        match,
      );
      return rows.map(toPostRef);
    });

  return {
    listBoards,
    getBoard,
    createBoard,
    findThread,
    getThread,
    createThread,
    updateThread,
    deleteThread,
    moderateThread,
    solveThread,
    getPost,
    createPost,
    updatePost,
    deletePost,
    toggleReaction,
    reportPost,
    listReports,
    resolveReport,
    me,
    getUser,
    suggestUsers,
    setRole,
    listNotifications,
    markNotificationsRead,
    search,
  };
};

export type Repo = ReturnType<typeof makeRepo>;

/** Fails with `Unauthorized` when no one is signed in. */
export const requireActor = (actor: Actor | null, message = "Sign in to post.") =>
  actor ? Effect.succeed(actor) : Effect.fail(new Unauthorized({ message }));
