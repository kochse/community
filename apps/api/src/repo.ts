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
  Conversation,
  ConversationPage,
  FeedPage,
  FeedThread,
  Forbidden,
  Me,
  Message,
  ModLogEntry,
  NotFound,
  Notification,
  Poll,
  PollOption,
  Post,
  PostRef,
  PublicUser,
  Reaction,
  Report,
  ReportedMessage,
  Revision,
  type Role,
  Stats,
  TagCount,
  Thread,
  ThreadWithPosts,
  Unauthorized,
  UserProfile,
} from "./domain.ts";
import type { FeedItem } from "./feed.ts";
import { type Lang, type Messages, messages } from "./messages.ts";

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

/** A handle suggestion from a display name: ASCII letters, digits and `_`, 3–30 long. */
export const handleBase = (name: string) => {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ß/g, "ss")
    .replace(/[^A-Za-z0-9_]/g, "")
    .slice(0, 26);
  return base.length >= 3 ? base : `user${base}`.slice(0, 26).padEnd(4, "_");
};
export const HANDLE = /^[A-Za-z0-9_]{3,30}$/;

/** Reputation: an accepted answer counts most, then reactions others gave, then posting. */
export const reputation = (s: { posts: number; accepted: number; reactions: number }) =>
  s.accepted * 15 + s.reactions * 2 + s.posts;

/** Badges, in display order, with what earns them. */
export const BADGES: {
  id: string;
  earned: (s: { posts: number; accepted: number; reactions: number; days: number }) => boolean;
}[] = [
  { id: "first-post", earned: (s) => s.posts >= 1 },
  { id: "helper", earned: (s) => s.accepted >= 1 },
  { id: "expert", earned: (s) => s.accepted >= 10 },
  { id: "popular", earned: (s) => s.reactions >= 25 },
  { id: "regular", earned: (s) => s.posts >= 50 },
  { id: "veteran", earned: (s) => s.days >= 365 },
];
export const TAG = /^[a-z0-9][a-z0-9-]{0,23}$/;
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
const decodeCursor = (cursor: string | undefined, parts: number, invalid = "Invalid cursor.") =>
  Effect.gen(function* () {
    if (cursor === undefined) return null;
    try {
      const raw = atob(cursor.replaceAll("-", "+").replaceAll("_", "/")).split("\n");
      if (raw.length === parts) return raw;
    } catch {
      // fall through
    }
    return yield* Effect.fail(new BadRequest({ message: invalid }));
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
  tags: string | null;
  has_poll: number;
  bookmarked: number;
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
  handle: string | null;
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
    subscribed: r.subscribed === 1,
    tags: r.tags ? r.tags.split(",").toSorted() : [],
    hasPoll: r.has_poll === 1,
    bookmarked: r.bookmarked === 1,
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
  t.solved_post_id, r.last_read_at, s.user_id IS NOT NULL AS subscribed,
  (SELECT group_concat(g.tag, ',') FROM thread_tags g WHERE g.thread_id = t.id) AS tags,
  EXISTS (SELECT 1 FROM polls pl WHERE pl.thread_id = t.id) AS has_poll,
  EXISTS (SELECT 1 FROM bookmarks bm WHERE bm.thread_id = t.id AND bm.user_id = v.id) AS bookmarked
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

const USER_SELECT = `SELECT u.id, u.name, u.email, u.image, u.createdAt, r.role, h.handle
  FROM "user" u LEFT JOIN user_roles r ON r.user_id = u.id
  LEFT JOIN user_handles h ON h.user_id = u.id`;

const toMessage = (r: {
  id: string;
  conversation_id: string;
  author_id: string | null;
  author: string | null;
  author_image: string | null;
  body: string;
  created_at: string;
}) =>
  new Message({
    id: r.id,
    conversationId: r.conversation_id,
    authorId: r.author_id,
    author: r.author ?? DELETED_USER,
    authorImage: r.author_image,
    body: r.body,
    createdAt: r.created_at,
  });

const MESSAGE_SELECT = `SELECT x.id, x.conversation_id, x.author_id, u.name AS author,
    u.image AS author_image, x.body, x.created_at
  FROM messages x LEFT JOIN "user" u ON u.id = x.author_id`;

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
  /** Language of error messages. */
  lang?: Lang;
  /** Called with the notifications each new post created. */
  onNotify?: (events: NotifyEvent[]) => void;
  /** Called when a private message was sent, with its recipient. */
  onMessage?: (event: { userId: string; actorName: string; conversationId: string }) => void;
}

const q = <A>(f: () => Promise<A>) => Effect.promise(f);

/**
 * The current time as ISO text, strictly increasing within this isolate, so rows written in the
 * same millisecond (a thread and its first reply) still sort in the order they were written.
 */
let lastNow = 0;
const monotonicNow = () => {
  lastNow = Math.max(Date.now(), lastNow + 1);
  return new Date(lastNow).toISOString();
};

export const makeRepo = (db: D1Like, options: RepoOptions) => {
  const now = options.now ?? monotonicNow;
  const newId = options.newId ?? (() => crypto.randomUUID());
  const m: Messages = messages(options.lang ?? "en");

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
        return yield* Effect.fail(new Forbidden({ message: m("onlyMods") }));
      }
    });

  /** The author of something, or a moderator. */
  /** Succeeds with `true` when the actor is acting as a moderator (not on their own content). */
  const requireOwnerOrModerator = (
    actor: Actor,
    authorId: string | null,
    what: "posts" | "threads",
  ) =>
    Effect.gen(function* () {
      if (authorId !== null && authorId === actor.id) return false;
      if (yield* isModerator(actor)) return true;
      return yield* Effect.fail(
        new Forbidden({ message: m(what === "posts" ? "ownPosts" : "ownThreads") }),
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
      const settings = yield* first<{ onboarded_at: string | null }>(
        `SELECT onboarded_at FROM user_settings WHERE user_id = ?`,
        actor.id,
      );
      if (!settings?.onboarded_at) {
        return yield* Effect.fail(new Forbidden({ message: m("onboardingRequired") }));
      }
      const ban = yield* activeBan(actor.id);
      if (ban) {
        return yield* Effect.fail(
          new Forbidden({
            message: m("banned", { until: ban.until?.slice(0, 10) ?? "", reason: ban.reason }),
          }),
        );
      }
    });

  const postCountOf = (userId: string) =>
    first<{ n: number }>(`SELECT COUNT(*) AS n FROM posts WHERE author_id = ?`, userId).pipe(
      Effect.map((r) => r?.n ?? 0),
    );

  /** Gives every user without a handle one, oldest accounts first. */
  let handlesChecked = false;
  const ensureHandles = () =>
    Effect.gen(function* () {
      if (handlesChecked) return;
      handlesChecked = true;
      const missing = yield* all<{ id: string; name: string }>(
        `SELECT u.id, u.name FROM "user" u
         WHERE NOT EXISTS (SELECT 1 FROM user_handles h WHERE h.user_id = u.id)
         ORDER BY u.createdAt LIMIT 200`,
      );
      for (const user of missing) {
        const base = handleBase(user.name);
        for (let n = 1; n < 1000; n++) {
          const candidate = n === 1 ? base : `${base}${n}`;
          const added = yield* run(
            `INSERT OR IGNORE INTO user_handles (user_id, handle) VALUES (?, ?)`,
            user.id,
            candidate,
          );
          if (added > 0) break;
        }
      }
    });

  const logMod = (
    actor: Actor,
    action: string,
    targetType: string,
    targetId: string,
    summary = "",
  ) =>
    run(
      `INSERT INTO mod_log (id, actor_id, actor_name, action, target_type, target_id, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      newId(),
      actor.id,
      actor.name,
      action,
      targetType,
      targetId,
      summary.slice(0, 200),
      now(),
    ).pipe(Effect.asVoid);

  const normalizeTags = (tags: readonly string[] | undefined) =>
    Effect.gen(function* () {
      const clean = [...new Set((tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))];
      if (clean.length > 5 || !clean.every((t) => TAG.test(t))) {
        return yield* Effect.fail(new BadRequest({ message: m("invalidTags") }));
      }
      return clean;
    });

  const toPublicUser = (r: UserRow) =>
    new PublicUser({
      id: r.id,
      name: r.name,
      handle: r.handle ?? handleOf(r.name),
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
          : Effect.fail(new NotFound({ message: m("boardNotFound", { slug }) })),
      ),
    );

  const listBoards = () =>
    all<BoardRow>(`${BOARD_SELECT} ORDER BY b.position, b.name`).pipe(
      Effect.map((rows) => rows.map(toBoard)),
    );

  const getBoard = (slug: string, viewer: Actor | null, cursor?: string, tag?: string) =>
    Effect.gen(function* () {
      const board = yield* findBoard(slug);
      const after = yield* decodeCursor(cursor, 2, m("invalidCursor"));
      const viewerId = viewer?.id ?? null;
      const byTag = tag
        ? ` AND EXISTS (SELECT 1 FROM thread_tags g2 WHERE g2.thread_id = t.id AND g2.tag = ?)`
        : "";
      const tagParam = tag ? [tag] : [];
      const pinned = after
        ? []
        : yield* all<ThreadRow>(
            `${THREAD_SELECT} WHERE t.board_id = ? AND t.pinned = 1${byTag}
             ORDER BY t.last_post_at DESC, t.id DESC`,
            viewerId,
            board.id,
            ...tagParam,
          );
      const rows = after
        ? yield* all<ThreadRow>(
            `${THREAD_SELECT} WHERE t.board_id = ? AND t.pinned = 0${byTag}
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
            `${THREAD_SELECT} WHERE t.board_id = ? AND t.pinned = 0${byTag}
             ORDER BY t.last_post_at DESC, t.id DESC LIMIT ?`,
            viewerId,
            board.id,
            ...tagParam,
            THREADS_PER_PAGE + 1,
          );
      const tags = yield* all<{ tag: string; n: number }>(
        `SELECT g.tag, COUNT(*) AS n FROM thread_tags g JOIN threads t ON t.id = g.thread_id
         WHERE t.board_id = ? GROUP BY g.tag ORDER BY n DESC, g.tag LIMIT 12`,
        board.id,
      );
      const page = rows.slice(0, THREADS_PER_PAGE);
      const last = page.at(-1);
      return new BoardWithThreads({
        board,
        pinned: pinned.map(toThread),
        threads: page.map(toThread),
        nextCursor:
          rows.length > THREADS_PER_PAGE && last ? encodeCursor(last.last_post_at, last.id) : null,
        tags: tags.map((t) => new TagCount({ tag: t.tag, count: t.n })),
      });
    });

  const createBoard = (
    actor: Actor,
    input: { slug: string; name: string; description: string; template?: string },
  ) =>
    Effect.gen(function* () {
      if ((yield* roleOf(actor)) !== "admin") {
        return yield* Effect.fail(new Forbidden({ message: m("onlyAdminsBoards") }));
      }
      const existing = yield* first(`SELECT id FROM boards WHERE slug = ?`, input.slug);
      if (existing) {
        return yield* Effect.fail(
          new Conflict({ message: m("boardExists", { slug: input.slug }) }),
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
      yield* logMod(actor, "board.create", "board", board.slug, board.name);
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
      yield* requireAdmin(actor, m("onlyAdminsBoards"));
      const board = yield* findBoard(slug);
      yield* run(
        `UPDATE boards SET name = ?, description = ?, template = ? WHERE id = ?`,
        input.name ?? board.name,
        input.description ?? board.description,
        input.template ?? board.template,
        board.id,
      );
      yield* logMod(actor, "board.update", "board", slug, input.name ?? board.name);
      return yield* findBoard(slug);
    });

  /** Cross-board thread feed: active (all), unsolved, or followed threads, optionally filtered by tag. */
  const listFeed = (
    viewer: Actor | null,
    input: { filter?: "active" | "unsolved" | "following"; tag?: string; cursor?: string } = {},
  ) =>
    Effect.gen(function* () {
      const filter = input.filter ?? "active";
      if (filter === "following" && !viewer) {
        return yield* Effect.fail(new Unauthorized({ message: m("signIn") }));
      }
      const after = yield* decodeCursor(input.cursor, 2, m("invalidCursor"));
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
          "EXISTS (SELECT 1 FROM thread_tags g2 WHERE g2.thread_id = t.id AND g2.tag = ?)",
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
           (SELECT group_concat(g.tag, ',') FROM thread_tags g WHERE g.thread_id = t.id) AS tags,
           EXISTS (SELECT 1 FROM polls pl WHERE pl.thread_id = t.id) AS has_poll,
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
      return new FeedPage({
        items: page.map(
          (r) =>
            new FeedThread({
              thread: toThread(r),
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
        tags: string | null;
        excerpt: string;
        created_at: string;
      }>(
        `SELECT t.id, t.title, COALESCE(u.name, t.author) AS author, b.name AS board_name,
           (SELECT group_concat(g.tag, ',') FROM thread_tags g WHERE g.thread_id = t.id) AS tags,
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
      const items: FeedItem[] = rows.map((r) => ({
        id: r.id,
        title: r.title,
        author: r.author,
        boardName: r.board_name,
        tags: r.tags ? r.tags.split(",").toSorted() : [],
        excerpt: r.excerpt,
        createdAt: r.created_at,
      }));
      return { board, items };
    });

  /** Deletes a board with all its threads and posts. */
  const deleteBoard = (actor: Actor, slug: string) =>
    Effect.gen(function* () {
      yield* requireAdmin(actor, m("onlyAdminsBoards"));
      const board = yield* findBoard(slug);
      yield* batch([
        stmt(
          `DELETE FROM search_fts WHERE post_id IN (
             SELECT p.id FROM posts p JOIN threads t ON t.id = p.thread_id WHERE t.board_id = ?)`,
          board.id,
        ),
        stmt(`DELETE FROM boards WHERE id = ?`, board.id),
      ]);
      yield* logMod(actor, "board.delete", "board", slug, board.name);
    });

  /** Sets the board order; `slugs` must list every board exactly once. */
  const reorderBoards = (actor: Actor, slugs: readonly string[]) =>
    Effect.gen(function* () {
      yield* requireAdmin(actor, m("onlyAdminsBoards"));
      const existing = yield* all<{ slug: string }>(`SELECT slug FROM boards`);
      const known = new Set(existing.map((b) => b.slug));
      if (
        slugs.length !== known.size ||
        new Set(slugs).size !== slugs.length ||
        !slugs.every((x) => known.has(x))
      ) {
        return yield* Effect.fail(new BadRequest({ message: m("listEveryBoard") }));
      }
      yield* batch(
        slugs.map((slug, i) => stmt(`UPDATE boards SET position = ? WHERE slug = ?`, i, slug)),
      );
      yield* logMod(actor, "board.reorder", "board", "*", slugs.join(", "));
      return yield* listBoards();
    });

  // --- Threads ---

  const findThread = (id: string, viewer: Actor | null = null) =>
    first<ThreadRow>(`${THREAD_SELECT} WHERE t.id = ?`, viewer?.id ?? null, id).pipe(
      Effect.flatMap((row) =>
        row
          ? Effect.succeed(toThread(row))
          : Effect.fail(new NotFound({ message: m("threadNotFound") })),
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

  /** Posts, accepted answers and reactions received (not counting one's own), per user. */
  const activityOf = (userIds: readonly string[]) =>
    Effect.gen(function* () {
      const result = new Map<string, { posts: number; accepted: number; reactions: number }>();
      const ids = [...new Set(userIds)];
      if (!ids.length) return result;
      const rows = yield* all<{ id: string; posts: number; accepted: number; reactions: number }>(
        `SELECT u.id,
           (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id) AS posts,
           (SELECT COUNT(*) FROM threads t JOIN posts p ON p.id = t.solved_post_id
              WHERE p.author_id = u.id AND (t.author_id IS NULL OR t.author_id != u.id)) AS accepted,
           (SELECT COUNT(*) FROM reactions r JOIN posts p ON p.id = r.post_id
              WHERE p.author_id = u.id AND r.user_id != u.id) AS reactions
         FROM "user" u WHERE u.id IN (${ids.map(() => "?").join(", ")})`,
        ...ids,
      );
      for (const r of rows) result.set(r.id, r);
      return result;
    });

  const toPosts = (rows: readonly PostRow[], viewer: Actor | null) =>
    Effect.gen(function* () {
      const reactions = yield* reactionsFor(
        rows.map((r) => r.id),
        viewer,
      );
      const activity = yield* activityOf(rows.flatMap((r) => (r.author_id ? [r.author_id] : [])));
      return rows.map((r) => {
        const stats = r.author_id ? activity.get(r.author_id) : undefined;
        return new Post({
          id: r.id,
          threadId: r.thread_id,
          authorId: r.author_id,
          author: r.author,
          authorImage: r.author_image,
          body: r.body,
          createdAt: r.created_at,
          editedAt: r.edited_at,
          reactions: reactions.get(r.id) ?? [],
          authorReputation: stats ? reputation(stats) : null,
        });
      });
    });

  const findPostRow = (id: string) =>
    first<PostRow>(`${POST_SELECT} WHERE p.id = ?`, id).pipe(
      Effect.flatMap((row) =>
        row ? Effect.succeed(row) : Effect.fail(new NotFound({ message: m("postNotFound") })),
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
      const after = yield* decodeCursor(cursor, 2, m("invalidCursor"));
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
        poll: yield* pollFor(thread.id, viewer),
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
    input: {
      title: string;
      body: string;
      tags?: readonly string[];
      poll?: { question: string; options: readonly string[]; multiple: boolean };
    },
  ) =>
    Effect.gen(function* () {
      yield* ensureCanWrite(actor);
      const board = yield* findBoard(slug);
      const tags = yield* normalizeTags(input.tags);
      const pollOptions = input.poll
        ? [...new Set(input.poll.options.map((o) => o.trim()).filter(Boolean))]
        : [];
      if (
        input.poll &&
        (!input.poll.question.trim() ||
          pollOptions.length < 2 ||
          pollOptions.length > 10 ||
          pollOptions.some((o) => o.length > 120))
      ) {
        return yield* Effect.fail(new BadRequest({ message: m("pollInvalid") }));
      }
      const id = newId();
      const at = now();
      yield* batch([
        stmt(
          `INSERT INTO threads (id, board_id, title, author, author_id, created_at, last_post_at, post_count)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
          id,
          board.id,
          input.title,
          actor.name,
          actor.id,
          at,
          at,
        ),
        ...tags.map((tag) =>
          stmt(`INSERT INTO thread_tags (thread_id, tag) VALUES (?, ?)`, id, tag),
        ),
        ...(input.poll
          ? [
              stmt(
                `INSERT INTO polls (thread_id, question, multiple, created_at) VALUES (?, ?, ?, ?)`,
                id,
                input.poll.question.trim(),
                input.poll.multiple ? 1 : 0,
                at,
              ),
              ...pollOptions.map((label, i) =>
                stmt(
                  `INSERT INTO poll_options (id, thread_id, label, position) VALUES (?, ?, ?, ?)`,
                  newId(),
                  id,
                  label,
                  i,
                ),
              ),
            ]
          : []),
      ]);
      yield* insertPost(actor, id, input.body, input.title, at);
      return yield* findThread(id, actor);
    });

  const updateThread = (
    actor: Actor,
    id: string,
    input: { title?: string; tags?: readonly string[] },
  ) =>
    Effect.gen(function* () {
      yield* ensureCanWrite(actor);
      const thread = yield* findThread(id);
      const asModerator = yield* requireOwnerOrModerator(actor, thread.authorId, "threads");
      const statements: D1StatementLike[] = [];
      if (input.title !== undefined) {
        const firstPost = yield* first<{ id: string }>(
          `SELECT id FROM posts WHERE thread_id = ? ORDER BY created_at, id LIMIT 1`,
          id,
        );
        statements.push(stmt(`UPDATE threads SET title = ? WHERE id = ?`, input.title, id));
        if (firstPost) {
          statements.push(
            stmt(`UPDATE search_fts SET title = ? WHERE post_id = ?`, input.title, firstPost.id),
          );
        }
      }
      if (input.tags !== undefined) {
        const tags = yield* normalizeTags(input.tags);
        statements.push(stmt(`DELETE FROM thread_tags WHERE thread_id = ?`, id));
        for (const tag of tags) {
          statements.push(stmt(`INSERT INTO thread_tags (thread_id, tag) VALUES (?, ?)`, id, tag));
        }
      }
      if (statements.length) yield* batch(statements);
      if (asModerator) yield* logMod(actor, "thread.edit", "thread", id, thread.title);
      return yield* findThread(id, actor);
    });

  const deleteThread = (actor: Actor, id: string) =>
    Effect.gen(function* () {
      const thread = yield* findThread(id);
      const asModerator = yield* requireOwnerOrModerator(actor, thread.authorId, "threads");
      yield* batch([
        stmt(
          `DELETE FROM search_fts WHERE post_id IN (SELECT id FROM posts WHERE thread_id = ?)`,
          id,
        ),
        stmt(`DELETE FROM threads WHERE id = ?`, id),
      ]);
      if (asModerator) yield* logMod(actor, "thread.delete", "thread", id, thread.title);
    });

  /** Moves a thread to another board (moderators only). */
  const moveThread = (actor: Actor, id: string, boardSlug: string) =>
    Effect.gen(function* () {
      yield* requireModerator(actor);
      const thread = yield* findThread(id);
      const targetBoard = yield* findBoard(boardSlug);
      if (thread.boardId === targetBoard.id) return yield* findThread(id, actor);
      yield* run(`UPDATE threads SET board_id = ? WHERE id = ?`, targetBoard.id, id);
      yield* logMod(actor, "thread.move", "thread", id, `${thread.title} → ${targetBoard.name}`);
      return yield* findThread(id, actor);
    });

  /** Merges `sourceId` into `targetId`, moving all posts, followers, bookmarks, tags and notifications. */
  const mergeThread = (actor: Actor, sourceId: string, targetId: string) =>
    Effect.gen(function* () {
      yield* requireModerator(actor);
      if (sourceId === targetId) {
        return yield* Effect.fail(new BadRequest({ message: m("cannotMergeSelf") }));
      }
      const source = yield* findThread(sourceId);
      const target = yield* findThread(targetId);
      const sourceOpening = yield* first<{ id: string }>(
        `SELECT id FROM posts WHERE thread_id = ? ORDER BY created_at, id LIMIT 1`,
        sourceId,
      );
      const mergedTags = [...new Set([...target.tags, ...source.tags])].slice(0, 5);
      yield* batch([
        ...(sourceOpening
          ? [stmt(`UPDATE search_fts SET title = '' WHERE post_id = ?`, sourceOpening.id)]
          : []),
        stmt(`UPDATE posts SET thread_id = ? WHERE thread_id = ?`, targetId, sourceId),
        stmt(`UPDATE notifications SET thread_id = ? WHERE thread_id = ?`, targetId, sourceId),
        stmt(
          `INSERT OR IGNORE INTO thread_subscriptions (user_id, thread_id, created_at)
           SELECT user_id, ?, created_at FROM thread_subscriptions WHERE thread_id = ?`,
          targetId,
          sourceId,
        ),
        stmt(
          `INSERT OR IGNORE INTO bookmarks (user_id, thread_id, created_at)
           SELECT user_id, ?, created_at FROM bookmarks WHERE thread_id = ?`,
          targetId,
          sourceId,
        ),
        ...mergedTags.map((tag) =>
          stmt(`INSERT OR IGNORE INTO thread_tags (thread_id, tag) VALUES (?, ?)`, targetId, tag),
        ),
        stmt(
          `UPDATE threads SET
             post_count = (SELECT COUNT(*) FROM posts WHERE thread_id = ?),
             last_post_at = COALESCE((SELECT MAX(created_at) FROM posts WHERE thread_id = ?), created_at)
           WHERE id = ?`,
          targetId,
          targetId,
          targetId,
        ),
        stmt(`DELETE FROM threads WHERE id = ?`, sourceId),
      ]);
      yield* logMod(actor, "thread.merge", "thread", targetId, `${source.title} → ${target.title}`);
      return yield* findThread(targetId, actor);
    });

  const moderateThread = (
    actor: Actor,
    id: string,
    input: { pinned?: boolean; locked?: boolean },
  ) =>
    Effect.gen(function* () {
      const thread = yield* findThread(id);
      yield* requireModerator(actor);
      if (input.pinned !== undefined) {
        yield* run(`UPDATE threads SET pinned = ? WHERE id = ?`, input.pinned ? 1 : 0, id);
        yield* logMod(
          actor,
          input.pinned ? "thread.pin" : "thread.unpin",
          "thread",
          id,
          thread.title,
        );
      }
      if (input.locked !== undefined) {
        yield* run(`UPDATE threads SET locked = ? WHERE id = ?`, input.locked ? 1 : 0, id);
        yield* logMod(
          actor,
          input.locked ? "thread.lock" : "thread.unlock",
          "thread",
          id,
          thread.title,
        );
      }
      return yield* findThread(id, actor);
    });

  // --- Polls ---

  const pollFor = (threadId: string, viewer: Actor | null) =>
    Effect.gen(function* () {
      const poll = yield* first<{ question: string; multiple: number; closed: number }>(
        `SELECT question, multiple, closed FROM polls WHERE thread_id = ?`,
        threadId,
      );
      if (!poll) return null;
      const choices = yield* all<{ id: string; label: string; votes: number }>(
        `SELECT o.id, o.label, (SELECT COUNT(*) FROM poll_votes v WHERE v.option_id = o.id) AS votes
         FROM poll_options o WHERE o.thread_id = ? ORDER BY o.position`,
        threadId,
      );
      const mine = viewer
        ? yield* all<{ option_id: string }>(
            `SELECT option_id FROM poll_votes WHERE thread_id = ? AND user_id = ?`,
            threadId,
            viewer.id,
          )
        : [];
      const voters = yield* first<{ n: number }>(
        `SELECT COUNT(DISTINCT user_id) AS n FROM poll_votes WHERE thread_id = ?`,
        threadId,
      );
      return new Poll({
        question: poll.question,
        multiple: poll.multiple === 1,
        closed: poll.closed === 1,
        options: choices.map((o) => new PollOption(o)),
        myVotes: mine.map((v) => v.option_id),
        voters: voters?.n ?? 0,
      });
    });

  /** Replaces the actor's votes; an empty list takes them back. */
  const vote = (actor: Actor, threadId: string, optionIds: readonly string[]) =>
    Effect.gen(function* () {
      yield* ensureCanWrite(actor);
      const poll = yield* pollFor(threadId, actor);
      if (!poll) return yield* Effect.fail(new NotFound({ message: m("pollMissing") }));
      if (poll.closed) return yield* Effect.fail(new Forbidden({ message: m("pollClosed") }));
      const ids = [...new Set(optionIds)];
      const known = new Set(poll.options.map((o) => o.id));
      if (!ids.every((id) => known.has(id))) {
        return yield* Effect.fail(new BadRequest({ message: m("pollChoice") }));
      }
      if (!poll.multiple && ids.length > 1) {
        return yield* Effect.fail(new BadRequest({ message: m("pollSingle") }));
      }
      const at = now();
      yield* batch([
        stmt(`DELETE FROM poll_votes WHERE thread_id = ? AND user_id = ?`, threadId, actor.id),
        ...ids.map((optionId) =>
          stmt(
            `INSERT INTO poll_votes (option_id, thread_id, user_id, created_at) VALUES (?, ?, ?, ?)`,
            optionId,
            threadId,
            actor.id,
            at,
          ),
        ),
      ]);
      return (yield* pollFor(threadId, actor))!;
    });

  const closePoll = (actor: Actor, threadId: string, closed: boolean) =>
    Effect.gen(function* () {
      const thread = yield* findThread(threadId);
      const asModerator = yield* requireOwnerOrModerator(actor, thread.authorId, "threads");
      const changed = yield* run(
        `UPDATE polls SET closed = ? WHERE thread_id = ?`,
        closed ? 1 : 0,
        threadId,
      );
      if (changed === 0) return yield* Effect.fail(new NotFound({ message: m("pollMissing") }));
      if (asModerator) {
        yield* logMod(actor, closed ? "poll.close" : "poll.open", "thread", threadId, thread.title);
      }
      return (yield* pollFor(threadId, actor))!;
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
          return yield* Effect.fail(new BadRequest({ message: m("postNotInThread") }));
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
        yield* ensureHandles();
        const mentioned = yield* all<{ id: string }>(
          `SELECT user_id AS id FROM user_handles WHERE handle IN (${handles.map(() => "?").join(", ")})`,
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
        return yield* Effect.fail(new Forbidden({ message: m("threadLocked") }));
      }
      const id = yield* insertPost(actor, threadId, body);
      return yield* getPost(id, actor);
    });

  const updatePost = (actor: Actor, id: string, body: string) =>
    Effect.gen(function* () {
      yield* ensureCanWrite(actor);
      const post = yield* findPostRow(id);
      const asModerator = yield* requireOwnerOrModerator(actor, post.author_id, "posts");
      if (body === post.body) return yield* getPost(id, actor);
      const at = now();
      yield* batch([
        stmt(
          `INSERT INTO post_revisions (id, post_id, body, editor_id, created_at) VALUES (?, ?, ?, ?, ?)`,
          newId(),
          id,
          post.body,
          actor.id,
          at,
        ),
        stmt(`UPDATE posts SET body = ?, edited_at = ? WHERE id = ?`, body, at, id),
        stmt(`UPDATE search_fts SET body = ? WHERE post_id = ?`, body, id),
      ]);
      if (asModerator) yield* logMod(actor, "post.edit", "post", id, post.body);
      return yield* getPost(id, actor);
    });

  /** Earlier versions of a post, oldest first. Author and moderators only. */
  const revisions = (actor: Actor, postId: string) =>
    Effect.gen(function* () {
      const post = yield* findPostRow(postId);
      if (post.author_id !== actor.id && !(yield* isModerator(actor))) {
        return yield* Effect.fail(new Forbidden({ message: m("revisionsHidden") }));
      }
      const rows = yield* all<{ body: string; created_at: string; editor_name: string | null }>(
        `SELECT r.body, r.created_at, u.name AS editor_name FROM post_revisions r
         LEFT JOIN "user" u ON u.id = r.editor_id
         WHERE r.post_id = ? ORDER BY r.created_at, r.id`,
        postId,
      );
      return rows.map(
        (r) => new Revision({ body: r.body, replacedAt: r.created_at, editorName: r.editor_name }),
      );
    });

  /** Deletes a reply. The opening post can't be deleted on its own; delete the thread instead. */
  const deletePost = (actor: Actor, id: string) =>
    Effect.gen(function* () {
      const post = yield* findPostRow(id);
      const asModerator = yield* requireOwnerOrModerator(actor, post.author_id, "posts");
      const opening = yield* first<{ id: string }>(
        `SELECT id FROM posts WHERE thread_id = ? ORDER BY created_at, id LIMIT 1`,
        post.thread_id,
      );
      if (opening?.id === id) {
        return yield* Effect.fail(new BadRequest({ message: m("deleteOpening") }));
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
      if (asModerator) yield* logMod(actor, "post.delete", "post", id, post.body);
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
      const posts = yield* all<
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
         WHERE r.resolved_at IS NULL`,
      );
      const messageReports = yield* all<{
        id: string;
        reason: string;
        reported_at: string;
        reporter_id: string;
        reporter_name: string;
        message_id: string;
        author_id: string | null;
        author: string | null;
        body: string;
        created_at: string;
      }>(
        `SELECT r.id, r.reason, r.created_at AS reported_at, r.reporter_id, ru.name AS reporter_name,
           x.id AS message_id, x.author_id, au.name AS author, x.body, x.created_at
         FROM message_reports r
         JOIN "user" ru ON ru.id = r.reporter_id
         JOIN messages x ON x.id = r.message_id
         LEFT JOIN "user" au ON au.id = x.author_id
         WHERE r.resolved_at IS NULL`,
      );
      return [
        ...posts.map(
          (r) =>
            new Report({
              id: r.id,
              kind: "post",
              reason: r.reason,
              createdAt: r.reported_at,
              reporterId: r.reporter_id,
              reporterName: r.reporter_name,
              post: toPostRef(r),
              message: null,
            }),
        ),
        ...messageReports.map(
          (r) =>
            new Report({
              id: r.id,
              kind: "message",
              reason: r.reason,
              createdAt: r.reported_at,
              reporterId: r.reporter_id,
              reporterName: r.reporter_name,
              post: null,
              message: new ReportedMessage({
                messageId: r.message_id,
                authorId: r.author_id,
                author: r.author ?? DELETED_USER,
                body: r.body,
                createdAt: r.created_at,
              }),
            }),
        ),
      ].toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
    });

  const resolveReport = (actor: Actor, id: string) =>
    Effect.gen(function* () {
      yield* requireModerator(actor);
      const at = now();
      const changed =
        (yield* run(
          `UPDATE reports SET resolved_at = ?, resolved_by = ? WHERE id = ? AND resolved_at IS NULL`,
          at,
          actor.id,
          id,
        )) ||
        (yield* run(
          `UPDATE message_reports SET resolved_at = ?, resolved_by = ? WHERE id = ? AND resolved_at IS NULL`,
          at,
          actor.id,
          id,
        ));
      if (changed === 0) {
        return yield* Effect.fail(new NotFound({ message: m("noOpenReport") }));
      }
      yield* logMod(actor, "report.resolve", "report", id);
    });

  // --- Users ---

  const me = (actor: Actor) =>
    Effect.gen(function* () {
      const role = yield* roleOf(actor);
      const unread = yield* first<{ n: number }>(
        `SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL`,
        actor.id,
      );
      const settings = yield* first<{ email_digest: number; onboarded_at: string | null }>(
        `SELECT email_digest, onboarded_at FROM user_settings WHERE user_id = ?`,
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
        handle: yield* handleOfUser(actor.id),
        unreadMessages: yield* unreadConversations(actor),
        onboarded: !!settings?.onboarded_at,
      });
    });

  const handleOfUser = (userId: string) =>
    Effect.gen(function* () {
      yield* ensureHandles();
      const row = yield* first<{ handle: string }>(
        `SELECT handle FROM user_handles WHERE user_id = ?`,
        userId,
      );
      return row?.handle ?? "";
    });

  /** By id, or by handle when `id` is `@handle`. */
  const findUser = (id: string) =>
    ensureHandles().pipe(
      Effect.flatMap(() =>
        id.startsWith("@")
          ? first<UserRow>(`${USER_SELECT} WHERE h.handle = ?`, id.slice(1))
          : first<UserRow>(`${USER_SELECT} WHERE u.id = ?`, id),
      ),
      Effect.flatMap((row) =>
        row ? Effect.succeed(row) : Effect.fail(new NotFound({ message: m("userNotFound") })),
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
      const stats = (yield* activityOf([user.id])).get(user.id) ?? {
        posts: 0,
        accepted: 0,
        reactions: 0,
      };
      const days = (Date.parse(now()) - Date.parse(toIso(user.createdAt))) / 86_400_000;
      return new UserProfile({
        user: toPublicUser(user),
        ban: viewer && (yield* isModerator(viewer)) ? yield* activeBan(user.id) : null,
        blocked: viewer
          ? !!(yield* first(
              `SELECT 1 FROM user_blocks WHERE user_id = ? AND blocked_id = ?`,
              viewer.id,
              user.id,
            ))
          : false,
        threadCount: counts?.threads ?? 0,
        postCount: counts?.posts ?? 0,
        acceptedAnswers: stats.accepted,
        reactionsReceived: stats.reactions,
        reputation: reputation(stats),
        badges: BADGES.filter((b) => b.earned({ ...stats, days })).map((b) => b.id),
        threads: threads.map(toThread),
        posts: posts.map(toPostRef),
      });
    });

  /** Mention autocomplete: users whose name or handle starts with `query`. */
  const suggestUsers = (query: string) =>
    Effect.gen(function* () {
      const term = query.trim().replace(/^@/, "");
      if (!term) return [];
      yield* ensureHandles();
      const like = `${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const rows = yield* all<UserRow>(
        `${USER_SELECT} WHERE u.name LIKE ? ESCAPE '\\' OR h.handle LIKE ? ESCAPE '\\'
         ORDER BY u.name LIMIT 8`,
        like,
        like,
      );
      return rows.map(toPublicUser);
    });

  const setRole = (actor: Actor, userId: string, role: "member" | "moderator") =>
    Effect.gen(function* () {
      if ((yield* roleOf(actor)) !== "admin") {
        return yield* Effect.fail(new Forbidden({ message: m("onlyAdminsRoles") }));
      }
      const user = yield* findUser(userId);
      if (options.adminEmails.has(user.email.toLowerCase())) {
        return yield* Effect.fail(new BadRequest({ message: m("adminsFromEnv") }));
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
      yield* logMod(actor, `role.${role}`, "user", userId, user.name);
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
      if (filters.tag) {
        where.push("EXISTS (SELECT 1 FROM thread_tags g WHERE g.thread_id = t.id AND g.tag = ?)");
        params.push(filters.tag);
      }
      if (filters.solved !== undefined) {
        where.push(filters.solved ? "t.solved_post_id IS NOT NULL" : "t.solved_post_id IS NULL");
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
        return yield* Effect.fail(new BadRequest({ message: m("cantBanMods") }));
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
      yield* logMod(
        actor,
        "user.ban",
        "user",
        user.id,
        `${user.name}: ${input.reason} (${input.days === null ? "∞" : `${input.days}d`})`,
      );
      return new Ban({ reason: input.reason, until });
    });

  const unbanUser = (actor: Actor, userId: string) =>
    Effect.gen(function* () {
      yield* requireModerator(actor);
      const user = yield* findUser(userId);
      const lifted = yield* run(`DELETE FROM bans WHERE user_id = ?`, user.id);
      if (lifted) yield* logMod(actor, "user.unban", "user", user.id, user.name);
    });

  // --- Settings, push, digests ---

  const updateSettings = (actor: Actor, input: { emailDigest?: boolean; handle?: string }) =>
    Effect.gen(function* () {
      if (input.handle !== undefined) {
        const handle = input.handle.trim().replace(/^@/, "");
        if (!HANDLE.test(handle)) {
          return yield* Effect.fail(new BadRequest({ message: m("handleInvalid") }));
        }
        const taken = yield* first<{ user_id: string }>(
          `SELECT user_id FROM user_handles WHERE handle = ?`,
          handle,
        );
        if (taken && taken.user_id !== actor.id) {
          return yield* Effect.fail(new Conflict({ message: m("handleTaken", { handle }) }));
        }
        yield* run(
          `INSERT INTO user_handles (user_id, handle) VALUES (?, ?)
           ON CONFLICT (user_id) DO UPDATE SET handle = excluded.handle`,
          actor.id,
          handle,
        );
      }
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
        return yield* Effect.fail(new BadRequest({ message: m("invalidPushEndpoint") }));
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
        handle: yield* handleOfUser(actor.id),
        messages: yield* all(
          `SELECT conversation_id, body, created_at FROM messages WHERE author_id = ? ORDER BY created_at`,
          actor.id,
        ),
        pollVotes: yield* all(
          `SELECT thread_id, option_id, created_at FROM poll_votes WHERE user_id = ?`,
          actor.id,
        ),
        blocks: yield* all(
          `SELECT blocked_id, created_at FROM user_blocks WHERE user_id = ?`,
          actor.id,
        ),
        bookmarks: yield* all(
          `SELECT thread_id, created_at FROM bookmarks WHERE user_id = ?`,
          actor.id,
        ),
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

  // --- Blocks and private messages ---

  const setBlocked = (actor: Actor, userId: string, blocked: boolean) =>
    Effect.gen(function* () {
      const user = yield* findUser(userId);
      if (user.id === actor.id) {
        return yield* Effect.fail(new BadRequest({ message: m("messageSelf") }));
      }
      if (blocked) {
        yield* run(
          `INSERT OR IGNORE INTO user_blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)`,
          actor.id,
          user.id,
          now(),
        );
      } else {
        yield* run(
          `DELETE FROM user_blocks WHERE user_id = ? AND blocked_id = ?`,
          actor.id,
          user.id,
        );
      }
    });

  /** Whether either person blocked the other. */
  const blockedBetween = (a: string, b: string) =>
    first(
      `SELECT 1 FROM user_blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)`,
      a,
      b,
      b,
      a,
    ).pipe(Effect.map((row) => !!row));

  interface ConversationRow {
    id: string;
    last_message_at: string;
    last_read_at: string;
    last_body: string | null;
    last_author: string | null;
    other_id: string | null;
  }
  const CONVERSATION_SELECT = `SELECT c.id, c.last_message_at, me.last_read_at,
      (SELECT body FROM messages x WHERE x.conversation_id = c.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1) AS last_body,
      (SELECT author_id FROM messages x WHERE x.conversation_id = c.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1) AS last_author,
      (SELECT o.user_id FROM conversation_members o WHERE o.conversation_id = c.id AND o.user_id != me.user_id) AS other_id
    FROM conversations c
    JOIN conversation_members me ON me.conversation_id = c.id AND me.user_id = ?`;

  const toConversation = (actor: Actor, row: ConversationRow) =>
    Effect.gen(function* () {
      const other = row.other_id
        ? yield* first<UserRow>(`${USER_SELECT} WHERE u.id = ?`, row.other_id)
        : null;
      return new Conversation({
        id: row.id,
        other: other ? toPublicUser(other) : null,
        lastMessage: (row.last_body ?? "").slice(0, 140),
        lastMessageAt: row.last_message_at,
        unread: row.last_message_at > row.last_read_at && row.last_author !== actor.id,
      });
    });

  const listConversations = (actor: Actor) =>
    Effect.gen(function* () {
      yield* ensureHandles();
      const rows = yield* all<ConversationRow>(
        `${CONVERSATION_SELECT} ORDER BY c.last_message_at DESC LIMIT 50`,
        actor.id,
      );
      const result: Conversation[] = [];
      for (const row of rows) result.push(yield* toConversation(actor, row));
      return result;
    });

  const unreadConversations = (actor: Actor) =>
    first<{ n: number }>(
      `SELECT COUNT(*) AS n FROM conversations c
       JOIN conversation_members me ON me.conversation_id = c.id AND me.user_id = ?
       WHERE c.last_message_at > me.last_read_at
         AND (SELECT author_id FROM messages x WHERE x.conversation_id = c.id
              ORDER BY x.created_at DESC, x.id DESC LIMIT 1) IS NOT ?`,
      actor.id,
      actor.id,
    ).pipe(Effect.map((r) => r?.n ?? 0));

  const findConversation = (actor: Actor, id: string) =>
    first<ConversationRow>(`${CONVERSATION_SELECT} WHERE c.id = ?`, actor.id, id).pipe(
      Effect.flatMap((row) =>
        row
          ? Effect.succeed(row)
          : Effect.fail(new NotFound({ message: m("conversationNotFound") })),
      ),
    );

  /** Whether the actor takes part in the conversation (for the live socket). */
  const isMember = (actor: Actor, conversationId: string) =>
    first(
      `SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?`,
      conversationId,
      actor.id,
    ).pipe(Effect.map((row) => !!row));

  /** A page of messages, newest page first; marks the conversation read. */
  const getConversation = (actor: Actor, id: string, cursor?: string) =>
    Effect.gen(function* () {
      const row = yield* findConversation(actor, id);
      const before = yield* decodeCursor(cursor, 2, m("invalidCursor"));
      const rows = before
        ? yield* all<Parameters<typeof toMessage>[0]>(
            `${MESSAGE_SELECT} WHERE x.conversation_id = ?
               AND (x.created_at < ? OR (x.created_at = ? AND x.id < ?))
             ORDER BY x.created_at DESC, x.id DESC LIMIT 51`,
            id,
            before[0],
            before[0],
            before[1],
          )
        : yield* all<Parameters<typeof toMessage>[0]>(
            `${MESSAGE_SELECT} WHERE x.conversation_id = ? ORDER BY x.created_at DESC, x.id DESC LIMIT 51`,
            id,
          );
      const page = rows.slice(0, 50);
      const oldest = page.at(-1);
      yield* run(
        `UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?`,
        now(),
        id,
        actor.id,
      );
      return new ConversationPage({
        conversation: yield* toConversation(actor, { ...row, last_read_at: row.last_message_at }),
        messages: page.toReversed().map(toMessage),
        nextCursor: rows.length > 50 && oldest ? encodeCursor(oldest.created_at, oldest.id) : null,
      });
    });

  const sendMessage = (actor: Actor, conversationId: string, body: string) =>
    Effect.gen(function* () {
      yield* ensureCanWrite(actor);
      const row = yield* findConversation(actor, conversationId);
      if (row.other_id && (yield* blockedBetween(actor.id, row.other_id))) {
        return yield* Effect.fail(new Forbidden({ message: m("messageBlocked") }));
      }
      const id = newId();
      const at = now();
      yield* batch([
        stmt(
          `INSERT INTO messages (id, conversation_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)`,
          id,
          conversationId,
          actor.id,
          body,
          at,
        ),
        stmt(`UPDATE conversations SET last_message_at = ? WHERE id = ?`, at, conversationId),
        stmt(
          `UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?`,
          at,
          conversationId,
          actor.id,
        ),
      ]);
      if (row.other_id)
        options.onMessage?.({ userId: row.other_id, actorName: actor.name, conversationId });
      return toMessage({
        id,
        conversation_id: conversationId,
        author_id: actor.id,
        author: actor.name,
        author_image: actor.image ?? null,
        body,
        created_at: at,
      });
    });

  /** Opens (or reuses) the conversation with `userId` and sends the first message. */
  const startConversation = (actor: Actor, userId: string, body: string) =>
    Effect.gen(function* () {
      yield* ensureCanWrite(actor);
      const other = yield* findUser(userId);
      if (other.id === actor.id) {
        return yield* Effect.fail(new BadRequest({ message: m("messageSelf") }));
      }
      if (yield* blockedBetween(actor.id, other.id)) {
        return yield* Effect.fail(new Forbidden({ message: m("messageBlocked") }));
      }
      const pairKey = [actor.id, other.id].toSorted().join(" ");
      const existing = yield* first<{ id: string }>(
        `SELECT id FROM conversations WHERE pair_key = ?`,
        pairKey,
      );
      const id = existing?.id ?? newId();
      if (!existing) {
        const at = now();
        yield* batch([
          stmt(
            `INSERT INTO conversations (id, pair_key, created_at, last_message_at) VALUES (?, ?, ?, ?)`,
            id,
            pairKey,
            at,
            at,
          ),
          stmt(
            `INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)`,
            id,
            actor.id,
          ),
          stmt(
            `INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)`,
            id,
            other.id,
          ),
        ]);
      }
      yield* sendMessage(actor, id, body);
      return yield* getConversation(actor, id);
    });

  /** Lets a conversation member report a message the other person wrote. */
  const reportMessage = (actor: Actor, messageId: string, reason: string) =>
    Effect.gen(function* () {
      yield* ensureCanWrite(actor);
      const message = yield* first<{ conversation_id: string; author_id: string | null }>(
        `SELECT conversation_id, author_id FROM messages WHERE id = ?`,
        messageId,
      );
      if (
        !message ||
        message.author_id === actor.id ||
        !(yield* isMember(actor, message.conversation_id))
      ) {
        return yield* Effect.fail(new NotFound({ message: m("messageNotFound") }));
      }
      yield* run(
        `INSERT INTO message_reports (id, message_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?)`,
        newId(),
        messageId,
        actor.id,
        reason,
        now(),
      );
    });

  /** Deletes a message: its author, or a moderator handling a report. Returns its conversation. */
  const deleteMessage = (actor: Actor, messageId: string) =>
    Effect.gen(function* () {
      const message = yield* first<{
        conversation_id: string;
        author_id: string | null;
        body: string;
      }>(`SELECT conversation_id, author_id, body FROM messages WHERE id = ?`, messageId);
      if (!message) return yield* Effect.fail(new NotFound({ message: m("messageNotFound") }));
      const own = message.author_id === actor.id;
      if (!own) {
        // Moderators may only delete messages someone reported, never read the rest.
        const reported = yield* first(
          `SELECT 1 FROM message_reports WHERE message_id = ?`,
          messageId,
        );
        if (!reported || !(yield* isModerator(actor))) {
          return yield* Effect.fail(new Forbidden({ message: m("onlyMods") }));
        }
      }
      yield* run(`DELETE FROM messages WHERE id = ?`, messageId);
      if (!own) yield* logMod(actor, "message.delete", "message", messageId, message.body);
      return message.conversation_id;
    });

  // --- Bookmarks, read state, onboarding ---

  const setBookmark = (actor: Actor, threadId: string, bookmarked: boolean) =>
    Effect.gen(function* () {
      yield* findThread(threadId);
      if (bookmarked) {
        yield* run(
          `INSERT OR IGNORE INTO bookmarks (user_id, thread_id, created_at) VALUES (?, ?, ?)`,
          actor.id,
          threadId,
          now(),
        );
      } else {
        yield* run(`DELETE FROM bookmarks WHERE user_id = ? AND thread_id = ?`, actor.id, threadId);
      }
      return yield* findThread(threadId, actor);
    });

  const listBookmarks = (actor: Actor) =>
    all<ThreadRow>(
      `${THREAD_SELECT} JOIN bookmarks b ON b.thread_id = t.id AND b.user_id = v.id
       ORDER BY b.created_at DESC LIMIT 100`,
      actor.id,
    ).pipe(Effect.map((rows) => rows.map(toThread)));

  /** Marks every thread in a board read, with their notifications. */
  const markBoardRead = (actor: Actor, slug: string) =>
    Effect.gen(function* () {
      const board = yield* findBoard(slug);
      yield* batch([
        stmt(
          `INSERT INTO thread_reads (user_id, thread_id, last_read_at)
           SELECT ?, id, last_post_at FROM threads WHERE board_id = ? AND true
           ON CONFLICT (user_id, thread_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
          actor.id,
          board.id,
        ),
        stmt(
          `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL
           AND thread_id IN (SELECT id FROM threads WHERE board_id = ?)`,
          now(),
          actor.id,
          board.id,
        ),
      ]);
    });

  /** The welcome step: accept the rules, optionally pick a name, handle and digest. */
  const onboard = (
    actor: Actor,
    input: { name?: string; handle?: string; emailDigest?: boolean },
  ) =>
    Effect.gen(function* () {
      // Handle first: it is the part that can be refused.
      yield* updateSettings(actor, { handle: input.handle, emailDigest: input.emailDigest });
      const name = input.name?.trim();
      if (name && name !== actor.name) {
        yield* run(`UPDATE "user" SET name = ?, updatedAt = ? WHERE id = ?`, name, now(), actor.id);
      }
      const updated = { ...actor, name: name || actor.name };
      yield* run(
        `INSERT INTO user_settings (user_id, onboarded_at) VALUES (?, ?)
         ON CONFLICT (user_id) DO UPDATE SET onboarded_at = excluded.onboarded_at`,
        actor.id,
        now(),
      );
      return yield* me(updated);
    });

  // --- Moderation log ---

  const listModLog = (actor: Actor) =>
    Effect.gen(function* () {
      yield* requireModerator(actor);
      const rows = yield* all<{
        id: string;
        actor_id: string | null;
        actor_name: string;
        action: string;
        target_type: string;
        target_id: string;
        summary: string;
        created_at: string;
      }>(`SELECT * FROM mod_log ORDER BY created_at DESC, id DESC LIMIT 100`);
      return rows.map(
        (r) =>
          new ModLogEntry({
            id: r.id,
            actorId: r.actor_id,
            actorName: r.actor_name,
            action: r.action,
            targetType: r.target_type,
            targetId: r.target_id,
            summary: r.summary,
            createdAt: r.created_at,
          }),
      );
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
    findThread,
    getThread,
    createThread,
    updateThread,
    deleteThread,
    moveThread,
    mergeThread,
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
    vote,
    closePoll,
    revisions,
    setBlocked,
    listConversations,
    getConversation,
    sendMessage,
    startConversation,
    isMember,
    listModLog,
    ensureHandles,
    listFeed,
    listTags,
    rssItems,
    reportMessage,
    deleteMessage,
    setBookmark,
    listBookmarks,
    markBoardRead,
    onboard,
  };
};

export type Repo = ReturnType<typeof makeRepo>;

/** Fails with `Unauthorized` when no one is signed in. */
export const requireActor = (actor: Actor | null, message = "Sign in to post.") =>
  actor ? Effect.succeed(actor) : Effect.fail(new Unauthorized({ message }));
