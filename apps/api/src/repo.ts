/**
 * Data access and permission rules over D1, independent of the Worker runtime so it can be
 * tested against plain SQLite (see `apps/api/test`).
 */
import * as Effect from "effect/Effect";
import {
  BadRequest,
  Ban,
  Board,
  DayCount,
  BoardWithThreads,
  Conflict,
  FeedPage,
  FeedThread,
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
  Stats,
  TagCount,
  Thread,
  ThreadWithPosts,
  Unauthorized,
  UserProfile,
} from "./domain.ts";
import type { FeedItem } from "./feed.ts";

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
  template: string;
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
  subscribed: number;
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
    template: r.template ?? "",
    createdAt: r.created_at,
    threadCount: r.thread_count,
  });
const toThread = (r: ThreadRow, tags: readonly string[] = []) =>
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
    subscribed: r.subscribed === 1,
    tags: [...tags],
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

/**
 * Threads, with the viewer's read state and subscription. The first bound parameter is the
 * viewer id (or null).
 */
const THREAD_SELECT = `SELECT t.id, t.board_id, t.title, t.author_id, COALESCE(u.name, t.author) AS author,
  u.image AS author_image, t.created_at, t.last_post_at, t.post_count, t.pinned, t.locked,
  t.solved_post_id, r.last_read_at, s.user_id IS NOT NULL AS subscribed
  FROM threads t
  CROSS JOIN (SELECT ? AS id) v
  LEFT JOIN "user" u ON u.id = t.author_id
  LEFT JOIN thread_reads r ON r.thread_id = t.id AND r.user_id = v.id
  LEFT JOIN thread_subscriptions s ON s.thread_id = t.id AND s.user_id = v.id`;

export const DELETED_USER = "Deleted user";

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

/** A notification that was just created, for delivery beyond the app (e.g. web push). */
export interface NotifyEvent {
  userId: string;
  kind: "mention" | "reply";
  actorName: string;
  threadId: string;
  threadTitle: string;
  postId: string;
}

export interface RepoOptions {
  /** Lower-cased emails of administrators. */
  adminEmails: ReadonlySet<string>;
  now?: () => string;
  newId?: () => string;
  /** Called with the notifications each new post created. */
  onNotify?: (events: NotifyEvent[]) => void;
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

  const activeBan = (userId: string) =>
    first<{ reason: string; until: string | null }>(
      `SELECT reason, until FROM bans WHERE user_id = ? AND (until IS NULL OR until > ?)`,
      userId,
      now(),
    ).pipe(Effect.map((row) => (row ? new Ban({ reason: row.reason, until: row.until }) : null)));

  /** Banned users can read but not write. */
  const ensureCanWrite = (actor: Actor) =>
    Effect.gen(function* () {
      const ban = yield* activeBan(actor.id);
      if (ban) {
        const until = ban.until ? ` until ${ban.until.slice(0, 10)}` : "";
        return yield* Effect.fail(
          new Forbidden({ message: `You are banned${until}: ${ban.reason}` }),
        );
      }
    });

  const postCountOf = (userId: string) =>
    first<{ n: number }>(`SELECT COUNT(*) AS n FROM posts WHERE author_id = ?`, userId).pipe(
      Effect.map((r) => r?.n ?? 0),
    );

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
    all<BoardRow>(`${BOARD_SELECT} ORDER BY b.position, b.name`).pipe(
      Effect.map((rows) => rows.map(toBoard)),
    );

  const tagsFor = (threadIds: readonly string[]) =>
    Effect.gen(function* () {
      const byThread = new Map<string, string[]>();
      if (threadIds.length === 0) return byThread;
      const rows = yield* all<{ thread_id: string; tag: string }>(
        `SELECT thread_id, tag FROM thread_tags
         WHERE thread_id IN (${threadIds.map(() => "?").join(", ")})
         ORDER BY tag`,
        ...threadIds,
      );
      for (const r of rows) {
        const list = byThread.get(r.thread_id) ?? [];
        list.push(r.tag);
        byThread.set(r.thread_id, list);
      }
      return byThread;
    });

  const toThreads = (rows: readonly ThreadRow[]) =>
    tagsFor(rows.map((r) => r.id)).pipe(
      Effect.map((tags) => rows.map((r) => toThread(r, tags.get(r.id) ?? []))),
    );

  const normalizeTags = (tags?: readonly string[]) =>
    [...new Set((tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 5);

  const replaceTags = (threadId: string, tags: readonly string[]) =>
    batch([
      stmt(`DELETE FROM thread_tags WHERE thread_id = ?`, threadId),
      ...tags.map((tag) =>
        stmt(`INSERT OR IGNORE INTO thread_tags (thread_id, tag) VALUES (?, ?)`, threadId, tag),
      ),
    ]);

  const getBoard = (slug: string, viewer: Actor | null, cursor?: string, tag?: string) =>
    Effect.gen(function* () {
      const board = yield* findBoard(slug);
      const after = yield* decodeCursor(cursor, 2);
      const viewerId = viewer?.id ?? null;
      const cleanTag = tag?.trim().toLowerCase() || null;
      const tagClause = cleanTag
        ? ` AND EXISTS (SELECT 1 FROM thread_tags tt WHERE tt.thread_id = t.id AND tt.tag = ?)`
        : "";
      const tagParam = cleanTag ? [cleanTag] : [];
      const pinned = after
        ? []
        : yield* all<ThreadRow>(
            `${THREAD_SELECT} WHERE t.board_id = ? AND t.pinned = 1${tagClause} ORDER BY t.last_post_at DESC, t.id DESC`,
            viewerId,
            board.id,
            ...tagParam,
          );
      const rows = after
        ? yield* all<ThreadRow>(
            `${THREAD_SELECT} WHERE t.board_id = ? AND t.pinned = 0${tagClause}
               AND (t.last_post_at < ? OR (t.last_post_at = ? AND t.id < ?))
             ORDER BY t.last_post_at DESC, t.id DESC LIMIT ?`,
            viewerId,
            board.id,
            ...tagParam,
            after[0],
            after[0],
            after[1],
            THREADS_PER_PAGE + 1,
          )
        : yield* all<ThreadRow>(
            `${THREAD_SELECT} WHERE t.board_id = ? AND t.pinned = 0${tagClause}
             ORDER BY t.last_post_at DESC, t.id DESC LIMIT ?`,
            viewerId,
            board.id,
            ...tagParam,
            THREADS_PER_PAGE + 1,
          );
      const page = rows.slice(0, THREADS_PER_PAGE);
      const last = page.at(-1);
      const allTags = yield* tagsFor([...pinned, ...page].map((r) => r.id));
      return new BoardWithThreads({
        board,
        pinned: pinned.map((r) => toThread(r, allTags.get(r.id) ?? [])),
        threads: page.map((r) => toThread(r, allTags.get(r.id) ?? [])),
        nextCursor:
          rows.length > THREADS_PER_PAGE && last ? encodeCursor(last.last_post_at, last.id) : null,
      });
    });

  const createBoard = (
    actor: Actor,
    input: { slug: string; name: string; description: string; template?: string },
  ) =>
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
        template: input.template ?? "",
        createdAt: now(),
        threadCount: 0,
      });
      yield* run(
        `INSERT INTO boards (id, slug, name, description, template, created_at, position)
         VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM boards))`,
        board.id,
        board.slug,
        board.name,
        board.description,
        board.template,
        board.createdAt,
      );
      return board;
    });

  const requireAdmin = (actor: Actor, message: string) =>
    Effect.gen(function* () {
      if ((yield* roleOf(actor)) !== "admin") {
        return yield* Effect.fail(new Forbidden({ message }));
      }
    });

  const updateBoard = (
    actor: Actor,
    slug: string,
    input: { name?: string; description?: string; template?: string },
  ) =>
    Effect.gen(function* () {
      yield* requireAdmin(actor, "Only admins can edit boards.");
      const board = yield* findBoard(slug);
      yield* run(
        `UPDATE boards SET name = ?, description = ?, template = ? WHERE id = ?`,
        input.name ?? board.name,
        input.description ?? board.description,
        input.template ?? board.template,
        board.id,
      );
      return yield* findBoard(slug);
    });

  /** Deletes a board with all its threads and posts. */
  const deleteBoard = (actor: Actor, slug: string) =>
    Effect.gen(function* () {
      yield* requireAdmin(actor, "Only admins can delete boards.");
      const board = yield* findBoard(slug);
      yield* batch([
        stmt(
          `DELETE FROM search_fts WHERE post_id IN (
             SELECT p.id FROM posts p JOIN threads t ON t.id = p.thread_id WHERE t.board_id = ?)`,
          board.id,
        ),
        stmt(`DELETE FROM boards WHERE id = ?`, board.id),
      ]);
    });

  /** Sets the board order; `slugs` must list every board exactly once. */
  const reorderBoards = (actor: Actor, slugs: readonly string[]) =>
    Effect.gen(function* () {
      yield* requireAdmin(actor, "Only admins can reorder boards.");
      const existing = yield* all<{ slug: string }>(`SELECT slug FROM boards`);
      const known = new Set(existing.map((b) => b.slug));
      if (
        slugs.length !== known.size ||
        new Set(slugs).size !== slugs.length ||
        !slugs.every((x) => known.has(x))
      ) {
        return yield* Effect.fail(new BadRequest({ message: "List every board exactly once." }));
      }
      yield* batch(
        slugs.map((slug, i) => stmt(`UPDATE boards SET position = ? WHERE slug = ?`, i, slug)),
      );
      return yield* listBoards();
    });

  // --- Threads ---

  const findThread = (id: string, viewer: Actor | null = null) =>
    first<ThreadRow>(`${THREAD_SELECT} WHERE t.id = ?`, viewer?.id ?? null, id).pipe(
      Effect.flatMap((row) =>
        row
          ? toThreads([row]).pipe(Effect.map((list) => list[0]!))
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

  const createThread = (
    actor: Actor,
    slug: string,
    input: { title: string; body: string; tags?: readonly string[] },
  ) =>
    Effect.gen(function* () {
      yield* ensureCanWrite(actor);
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
      const tags = normalizeTags(input.tags);
      if (tags.length) yield* replaceTags(id, tags);
      yield* insertPost(actor, id, input.body, input.title, at);
      return yield* findThread(id, actor);
    });

  const updateThread = (
    actor: Actor,
    id: string,
    input: { title: string; tags?: readonly string[] },
  ) =>
    Effect.gen(function* () {
      yield* ensureCanWrite(actor);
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
      if (input.tags !== undefined) {
        yield* replaceTags(id, normalizeTags(input.tags));
      }
      return yield* findThread(id, actor);
    });

  /** Cross-board thread feed: active (all), unsolved, or followed threads, optionally filtered by tag. */
  const listFeed = (
    viewer: Actor | null,
    input: { filter?: "active" | "unsolved" | "following"; tag?: string; cursor?: string } = {},
  ) =>
    Effect.gen(function* () {
      const filter = input.filter ?? "active";
      if (filter === "following" && !viewer) {
        return yield* Effect.fail(
          new Unauthorized({ message: "Sign in to see followed threads." }),
        );
      }
      const after = yield* decodeCursor(input.cursor, 2);
      const where: string[] = [];
      const params: unknown[] = [viewer?.id ?? null];
      if (filter === "unsolved") {
        where.push("t.solved_post_id IS NULL");
      } else if (filter === "following") {
        where.push("s.user_id IS NOT NULL");
      }
      const cleanTag = input.tag?.trim().toLowerCase() || null;
      if (cleanTag) {
        where.push(
          "EXISTS (SELECT 1 FROM thread_tags tt WHERE tt.thread_id = t.id AND tt.tag = ?)",
        );
        params.push(cleanTag);
      }
      if (after) {
        where.push("(t.last_post_at < ? OR (t.last_post_at = ? AND t.id < ?))");
        params.push(after[0], after[0], after[1]);
      }
      const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const rows = yield* all<ThreadRow & { board_slug: string; board_name: string }>(
        `SELECT t.id, t.board_id, t.title, t.author_id, COALESCE(u.name, t.author) AS author,
           u.image AS author_image, t.created_at, t.last_post_at, t.post_count, t.pinned, t.locked,
           t.solved_post_id, r.last_read_at, s.user_id IS NOT NULL AS subscribed,
           b.slug AS board_slug, b.name AS board_name
         FROM threads t
         CROSS JOIN (SELECT ? AS id) v
         JOIN boards b ON b.id = t.board_id
         LEFT JOIN "user" u ON u.id = t.author_id
         LEFT JOIN thread_reads r ON r.thread_id = t.id AND r.user_id = v.id
         LEFT JOIN thread_subscriptions s ON s.thread_id = t.id AND s.user_id = v.id
         ${whereSql}
         ORDER BY t.last_post_at DESC, t.id DESC LIMIT ?`,
        ...params,
        THREADS_PER_PAGE + 1,
      );
      const page = rows.slice(0, THREADS_PER_PAGE);
      const last = page.at(-1);
      const tags = yield* tagsFor(page.map((r) => r.id));
      return new FeedPage({
        items: page.map(
          (r) =>
            new FeedThread({
              thread: toThread(r, tags.get(r.id) ?? []),
              boardSlug: r.board_slug,
              boardName: r.board_name,
            }),
        ),
        nextCursor:
          rows.length > THREADS_PER_PAGE && last ? encodeCursor(last.last_post_at, last.id) : null,
      });
    });

  /** Top tags across the community, ordered by usage count. */
  const listTags = () =>
    all<{ tag: string; count: number }>(
      `SELECT tag, COUNT(*) AS count FROM thread_tags GROUP BY tag ORDER BY count DESC, tag LIMIT 30`,
    ).pipe(Effect.map((rows) => rows.map((r) => new TagCount({ tag: r.tag, count: r.count }))));

  /** Latest threads (globally or for one board) for RSS feeds. */
  const rssItems = (boardSlug?: string) =>
    Effect.gen(function* () {
      const board = boardSlug ? yield* findBoard(boardSlug) : null;
      const rows = yield* all<{
        id: string;
        title: string;
        author: string;
        board_name: string;
        excerpt: string;
        created_at: string;
      }>(
        `SELECT t.id, t.title, COALESCE(u.name, t.author) AS author, b.name AS board_name,
           COALESCE(
             (SELECT SUBSTR(p.body, 1, 400) FROM posts p WHERE p.thread_id = t.id ORDER BY p.created_at, p.id LIMIT 1),
             ''
           ) AS excerpt,
           t.created_at
         FROM threads t
         JOIN boards b ON b.id = t.board_id
         LEFT JOIN "user" u ON u.id = t.author_id
         ${board ? "WHERE t.board_id = ?" : ""}
         ORDER BY t.created_at DESC, t.id DESC LIMIT 30`,
        ...(board ? [board.id] : []),
      );
      const tags = yield* tagsFor(rows.map((r) => r.id));
      const items: FeedItem[] = rows.map((r) => ({
        id: r.id,
        title: r.title,
        author: r.author,
        boardName: r.board_name,
        tags: tags.get(r.id) ?? [],
        excerpt: r.excerpt,
        createdAt: r.created_at,
      }));
      return { board, items };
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
        stmt(
          `INSERT OR IGNORE INTO thread_subscriptions (user_id, thread_id, created_at) VALUES (?, ?, ?)`,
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
      const subscribers = yield* all<{ user_id: string }>(
        `SELECT user_id FROM thread_subscriptions WHERE thread_id = ?`,
        threadId,
      );
      for (const sub of subscribers) {
        if (!recipients.has(sub.user_id)) recipients.set(sub.user_id, "reply");
      }
      recipients.delete(actor.id);
      if (recipients.size === 0) return;
      if (options.onNotify) {
        const thread = yield* first<{ title: string }>(
          `SELECT title FROM threads WHERE id = ?`,
          threadId,
        );
        options.onNotify(
          [...recipients].map(([userId, kind]) => ({
            userId,
            kind,
            actorName: actor.name,
            threadId,
            threadTitle: thread?.title ?? "",
            postId,
          })),
        );
      }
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

  const setSubscription = (actor: Actor, threadId: string, subscribed: boolean) =>
    Effect.gen(function* () {
      yield* findThread(threadId);
      if (subscribed) {
        yield* run(
          `INSERT OR IGNORE INTO thread_subscriptions (user_id, thread_id, created_at) VALUES (?, ?, ?)`,
          actor.id,
          threadId,
          now(),
        );
      } else {
        yield* run(
          `DELETE FROM thread_subscriptions WHERE user_id = ? AND thread_id = ?`,
          actor.id,
          threadId,
        );
      }
      return yield* findThread(threadId, actor);
    });

  const createPost = (actor: Actor, threadId: string, body: string) =>
    Effect.gen(function* () {
      yield* ensureCanWrite(actor);
      const thread = yield* findThread(threadId);
      if (thread.locked && !(yield* isModerator(actor))) {
        return yield* Effect.fail(new Forbidden({ message: "This thread is locked." }));
      }
      const id = yield* insertPost(actor, threadId, body);
      return yield* getPost(id, actor);
    });

  const updatePost = (actor: Actor, id: string, body: string) =>
    Effect.gen(function* () {
      yield* ensureCanWrite(actor);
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
      yield* ensureCanWrite(actor);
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
      yield* ensureCanWrite(actor);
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
      const settings = yield* first<{ email_digest: number }>(
        `SELECT email_digest FROM user_settings WHERE user_id = ?`,
        actor.id,
      );
      return new Me({
        id: actor.id,
        name: actor.name,
        email: actor.email,
        image: actor.image ?? null,
        role,
        unreadNotifications: unread?.n ?? 0,
        postCount: yield* postCountOf(actor.id),
        ban: yield* activeBan(actor.id),
        emailDigest: settings?.email_digest === 1,
      });
    });

  /** By id, or by handle when `id` is `@handle`. */
  const findUser = (id: string) =>
    (id.startsWith("@")
      ? first<UserRow>(
          `${USER_SELECT} WHERE REPLACE(u.name, ' ', '') = ? COLLATE NOCASE ORDER BY u.createdAt LIMIT 1`,
          id.slice(1),
        )
      : first<UserRow>(`${USER_SELECT} WHERE u.id = ?`, id)
    ).pipe(
      Effect.flatMap((row) =>
        row ? Effect.succeed(row) : Effect.fail(new NotFound({ message: "User not found." })),
      ),
    );

  const getUser = (id: string, viewer: Actor | null) =>
    Effect.gen(function* () {
      const user = yield* findUser(id);
      id = user.id;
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
        ban: viewer && (yield* isModerator(viewer)) ? yield* activeBan(user.id) : null,
        threadCount: counts?.threads ?? 0,
        postCount: counts?.posts ?? 0,
        threads: yield* toThreads(threads),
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

  const search = (
    query: string,
    filters: { board?: string; authorId?: string; solved?: boolean; tag?: string } = {},
  ) =>
    Effect.gen(function* () {
      const match = toFtsQuery(query);
      if (!match) return [];
      const where: string[] = [];
      const params: unknown[] = [match];
      if (filters.board) {
        where.push("b.slug = ?");
        params.push(filters.board);
      }
      if (filters.authorId) {
        where.push("p.author_id = ?");
        params.push(filters.authorId);
      }
      if (filters.solved !== undefined) {
        where.push(filters.solved ? "t.solved_post_id IS NOT NULL" : "t.solved_post_id IS NULL");
      }
      const cleanTag = filters.tag?.trim().toLowerCase();
      if (cleanTag) {
        where.push(
          "EXISTS (SELECT 1 FROM thread_tags tt WHERE tt.thread_id = t.id AND tt.tag = ?)",
        );
        params.push(cleanTag);
      }
      const rows = yield* all<PostRefRow>(
        `SELECT p.id AS post_id, t.id AS thread_id, t.title AS thread_title, b.slug AS board_slug,
           b.name AS board_name, p.author_id, COALESCE(u.name, p.author) AS author,
           u.image AS author_image,
           snippet(search_fts, 2, char(2), char(3), '…', 24) AS excerpt, p.created_at
         FROM search_fts
         JOIN posts p ON p.id = search_fts.post_id
         JOIN threads t ON t.id = p.thread_id
         JOIN boards b ON b.id = t.board_id
         LEFT JOIN "user" u ON u.id = p.author_id
         WHERE search_fts MATCH ? ${where.map((w) => `AND ${w}`).join(" ")}
         ORDER BY search_fts.rank LIMIT 30`,
        ...params,
      );
      return rows.map(toPostRef);
    });

  // --- Bans ---

  /** Moderators can ban members (not other moderators or admins). */
  const banUser = (actor: Actor, userId: string, input: { reason: string; days: number | null }) =>
    Effect.gen(function* () {
      yield* requireModerator(actor);
      const user = yield* findUser(userId);
      if (roleFor(user.email, user.role) !== "member") {
        return yield* Effect.fail(
          new BadRequest({ message: "Moderators and admins can't be banned." }),
        );
      }
      const at = now();
      const until =
        input.days === null
          ? null
          : new Date(Date.parse(at) + input.days * 86_400_000).toISOString();
      yield* run(
        `INSERT INTO bans (user_id, reason, until, created_by, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET reason = excluded.reason, until = excluded.until,
           created_by = excluded.created_by, created_at = excluded.created_at`,
        user.id,
        input.reason,
        until,
        actor.id,
        at,
      );
      return new Ban({ reason: input.reason, until });
    });

  const unbanUser = (actor: Actor, userId: string) =>
    Effect.gen(function* () {
      yield* requireModerator(actor);
      const user = yield* findUser(userId);
      yield* run(`DELETE FROM bans WHERE user_id = ?`, user.id);
    });

  // --- Settings, push, digests ---

  const updateSettings = (actor: Actor, input: { emailDigest?: boolean }) =>
    Effect.gen(function* () {
      if (input.emailDigest !== undefined) {
        yield* run(
          `INSERT INTO user_settings (user_id, email_digest) VALUES (?, ?)
           ON CONFLICT (user_id) DO UPDATE SET email_digest = excluded.email_digest`,
          actor.id,
          input.emailDigest ? 1 : 0,
        );
      }
      return yield* me(actor);
    });

  const savePushSubscription = (
    actor: Actor,
    sub: { endpoint: string; p256dh: string; auth: string },
  ) =>
    Effect.gen(function* () {
      if (!sub.endpoint.startsWith("https://")) {
        return yield* Effect.fail(new BadRequest({ message: "Invalid push endpoint." }));
      }
      yield* run(
        `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh,
           auth = excluded.auth`,
        sub.endpoint,
        actor.id,
        sub.p256dh,
        sub.auth,
        now(),
      );
    });

  /** Removes a subscription; with an actor, only if it's theirs. */
  const deletePushSubscription = (endpoint: string, actor?: Actor) =>
    run(
      actor
        ? `DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?`
        : `DELETE FROM push_subscriptions WHERE endpoint = ?`,
      ...(actor ? [endpoint, actor.id] : [endpoint]),
    ).pipe(Effect.asVoid);

  const pushSubscriptionsFor = (userIds: readonly string[]) =>
    userIds.length
      ? all<{ endpoint: string; user_id: string; p256dh: string; auth: string }>(
          `SELECT endpoint, user_id, p256dh, auth FROM push_subscriptions
           WHERE user_id IN (${userIds.map(() => "?").join(", ")})`,
          ...userIds,
        )
      : Effect.succeed([]);

  /**
   * Users who opted into email digests and have unread notifications they haven't been
   * emailed about yet, with those notifications.
   */
  const pendingDigests = () =>
    Effect.gen(function* () {
      const users = yield* all<{ id: string; name: string; email: string; since: string }>(
        `SELECT u.id, u.name, u.email, COALESCE(s.last_digest_at, '') AS since
         FROM user_settings s JOIN "user" u ON u.id = s.user_id
         WHERE s.email_digest = 1 AND EXISTS (
           SELECT 1 FROM notifications n
           WHERE n.user_id = u.id AND n.read_at IS NULL AND n.created_at > COALESCE(s.last_digest_at, ''))
         LIMIT 100`,
      );
      const digests = [];
      for (const user of users) {
        const items = yield* all<{
          kind: "mention" | "reply";
          actor_name: string | null;
          thread_id: string;
          thread_title: string;
          post_id: string | null;
        }>(
          `SELECT n.kind, a.name AS actor_name, n.thread_id, t.title AS thread_title, n.post_id
           FROM notifications n JOIN threads t ON t.id = n.thread_id
           LEFT JOIN "user" a ON a.id = n.actor_id
           WHERE n.user_id = ? AND n.read_at IS NULL AND n.created_at > ?
           ORDER BY n.created_at DESC LIMIT 20`,
          user.id,
          user.since,
        );
        digests.push({ user, items });
      }
      return digests;
    });

  const markDigestSent = (userId: string, at = now()) =>
    run(`UPDATE user_settings SET last_digest_at = ? WHERE user_id = ?`, at, userId).pipe(
      Effect.asVoid,
    );

  // --- Uploads ---

  const recordUpload = (actor: Actor, key: string) =>
    run(
      `INSERT INTO uploads (key, user_id, created_at) VALUES (?, ?, ?)`,
      key,
      actor.id,
      now(),
    ).pipe(Effect.asVoid);

  /** Uploads older than `olderThan` that no post links to. */
  const orphanedUploads = (olderThan: string) =>
    all<{ key: string }>(
      `SELECT key FROM uploads u WHERE u.created_at < ?
       AND NOT EXISTS (SELECT 1 FROM posts p WHERE instr(p.body, '/api/uploads/' || u.key) > 0)
       ORDER BY u.created_at LIMIT 200`,
      olderThan,
    ).pipe(Effect.map((rows) => rows.map((r) => r.key)));

  const forgetUploads = (keys: readonly string[]) =>
    keys.length
      ? run(`DELETE FROM uploads WHERE key IN (${keys.map(() => "?").join(", ")})`, ...keys).pipe(
          Effect.asVoid,
        )
      : Effect.void;

  // --- Account ---

  /** Everything stored about the user, for download. */
  const exportAccount = (actor: Actor) =>
    Effect.gen(function* () {
      const user = yield* first(
        `SELECT id, name, email, image, createdAt, updatedAt FROM "user" WHERE id = ?`,
        actor.id,
      );
      return {
        exportedAt: now(),
        user,
        role: yield* roleOf(actor),
        settings: yield* first(
          `SELECT email_digest, last_digest_at FROM user_settings WHERE user_id = ?`,
          actor.id,
        ),
        threads: yield* all(
          `SELECT id, board_id, title, created_at FROM threads WHERE author_id = ? ORDER BY created_at`,
          actor.id,
        ),
        posts: yield* all(
          `SELECT id, thread_id, body, created_at, edited_at FROM posts WHERE author_id = ? ORDER BY created_at`,
          actor.id,
        ),
        reactions: yield* all(
          `SELECT post_id, emoji, created_at FROM reactions WHERE user_id = ? ORDER BY created_at`,
          actor.id,
        ),
        subscriptions: yield* all(
          `SELECT thread_id, created_at FROM thread_subscriptions WHERE user_id = ?`,
          actor.id,
        ),
        notifications: yield* all(
          `SELECT kind, thread_id, post_id, created_at, read_at FROM notifications WHERE user_id = ? ORDER BY created_at`,
          actor.id,
        ),
        reports: yield* all(
          `SELECT post_id, reason, created_at FROM reports WHERE reporter_id = ?`,
          actor.id,
        ),
        uploads: yield* all(`SELECT key, created_at FROM uploads WHERE user_id = ?`, actor.id),
        pushSubscriptions: yield* all(
          `SELECT created_at FROM push_subscriptions WHERE user_id = ?`,
          actor.id,
        ),
      };
    });

  /**
   * Deletes the account. With `deleteContent`, the user's threads and posts go too; otherwise
   * they stay, attributed to "Deleted user".
   */
  const deleteAccount = (actor: Actor, deleteContent: boolean) =>
    Effect.gen(function* () {
      if (deleteContent) {
        const touched = yield* all<{ thread_id: string }>(
          `SELECT DISTINCT thread_id FROM posts WHERE author_id = ?`,
          actor.id,
        );
        yield* batch([
          stmt(
            `DELETE FROM search_fts WHERE post_id IN (
               SELECT id FROM posts WHERE author_id = ?
               UNION SELECT p.id FROM posts p JOIN threads t ON t.id = p.thread_id WHERE t.author_id = ?)`,
            actor.id,
            actor.id,
          ),
          stmt(`DELETE FROM threads WHERE author_id = ?`, actor.id),
          stmt(`DELETE FROM posts WHERE author_id = ?`, actor.id),
          ...touched.map((t) =>
            stmt(
              `UPDATE threads SET
                 post_count = (SELECT COUNT(*) FROM posts WHERE thread_id = threads.id),
                 last_post_at = COALESCE((SELECT MAX(created_at) FROM posts WHERE thread_id = threads.id), created_at)
               WHERE id = ?`,
              t.thread_id,
            ),
          ),
          // A thread whose remaining posts were all by this user is now empty.
          stmt(`DELETE FROM threads WHERE post_count = 0`),
        ]);
      } else {
        yield* batch([
          stmt(`UPDATE posts SET author = ? WHERE author_id = ?`, DELETED_USER, actor.id),
          stmt(`UPDATE threads SET author = ? WHERE author_id = ?`, DELETED_USER, actor.id),
        ]);
      }
      // Cascades to sessions, accounts, reactions, notifications, settings, subscriptions, …
      yield* run(`DELETE FROM "user" WHERE id = ?`, actor.id);
    });

  // --- Stats ---

  const stats = (actor: Actor) =>
    Effect.gen(function* () {
      yield* requireModerator(actor);
      const at = now();
      const weekAgo = new Date(Date.parse(at) - 7 * 86_400_000).toISOString();
      const monthStart = new Date(Date.parse(at.slice(0, 10)) - 29 * 86_400_000);
      const totals = yield* first<{
        users: number;
        threads: number;
        posts: number;
        active: number;
        fresh: number;
        reports: number;
      }>(
        `SELECT (SELECT COUNT(*) FROM "user") AS users,
                (SELECT COUNT(*) FROM threads) AS threads,
                (SELECT COUNT(*) FROM posts) AS posts,
                (SELECT COUNT(DISTINCT author_id) FROM posts WHERE created_at >= ?) AS active,
                (SELECT COUNT(*) FROM "user" WHERE createdAt >= ?) AS fresh,
                (SELECT COUNT(*) FROM reports WHERE resolved_at IS NULL) AS reports`,
        weekAgo,
        weekAgo,
      );
      const perDay = yield* all<{ day: string; n: number }>(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM posts
         WHERE created_at >= ? GROUP BY day`,
        monthStart.toISOString(),
      );
      const counts = new Map(perDay.map((r) => [r.day, r.n]));
      const postsPerDay = Array.from({ length: 30 }, (_, i) => {
        const day = new Date(monthStart.getTime() + i * 86_400_000).toISOString().slice(0, 10);
        return new DayCount({ day, posts: counts.get(day) ?? 0 });
      });
      return new Stats({
        users: totals?.users ?? 0,
        threads: totals?.threads ?? 0,
        posts: totals?.posts ?? 0,
        activeUsers7d: totals?.active ?? 0,
        newUsers7d: totals?.fresh ?? 0,
        openReports: totals?.reports ?? 0,
        postsPerDay,
      });
    });

  return {
    listBoards,
    getBoard,
    createBoard,
    listFeed,
    listTags,
    rssItems,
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
    updateBoard,
    deleteBoard,
    reorderBoards,
    setSubscription,
    ensureCanWrite,
    postCountOf,
    banUser,
    unbanUser,
    updateSettings,
    savePushSubscription,
    deletePushSubscription,
    pushSubscriptionsFor,
    pendingDigests,
    markDigestSent,
    recordUpload,
    orphanedUploads,
    forgetUploads,
    exportAccount,
    deleteAccount,
    stats,
  };
};

export type Repo = ReturnType<typeof makeRepo>;

/** Fails with `Unauthorized` when no one is signed in. */
export const requireActor = (actor: Actor | null, message = "Sign in to post.") =>
  actor ? Effect.succeed(actor) : Effect.fail(new Unauthorized({ message }));
