/**
 * The HTTP API (Effect HttpApi handlers), independent of Cloudflare: the Worker passes in its
 * bindings as `ApiDeps`, and the integration tests pass in-memory ones. Routes that need raw
 * requests (auth, uploads, WebSockets) stay in worker.ts.
 */
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as OpenApi from "effect/http-api/OpenApi";
import { type ClientConfig, CommunityApi, Forbidden, TooManyRequests } from "./domain.ts";
import type { LiveEvent } from "./live.ts";
import { type Lang, langFrom, type Messages, messages } from "./messages.ts";
import { type Actor, type NotifyEvent, type Repo, requireActor } from "./repo.ts";

/** A push notification to deliver to all of a user's browsers. */
export interface PushMessage {
  userId: string;
  title: string;
  body: string;
  url: string;
  tag: string;
}

export interface RepoHooks {
  onNotify?: (events: NotifyEvent[]) => void;
  onMessage?: (event: { userId: string; actorName: string; conversationId: string }) => void;
}

export interface ApiDeps<R> {
  /** A data layer for one request, with messages in `lang`. */
  repo: (lang: Lang, hooks?: RepoHooks) => Effect.Effect<Repo, never, R>;
  /** The signed-in user, from the request's cookies. */
  viewer: (headers: Headers) => Effect.Effect<Actor | null, never, R>;
  /** Counts a write against the user's budget; `false` when over it. */
  allowWrite: (user: Actor) => Effect.Effect<boolean, never, R>;
  /** Verifies a Turnstile token (only asked for a member's first post). `null` = not configured. */
  verifyHuman:
    | ((token: string | undefined, ip: string | undefined) => Effect.Effect<boolean, never, R>)
    | null;
  /** Tells a live room (a thread id, or `dm:<conversation id>`) that something changed. */
  broadcast: (room: string, event: LiveEvent) => Effect.Effect<void, never, R>;
  deliverPush: (messages: readonly PushMessage[]) => Effect.Effect<void, never, R>;
  /** Removes a deleted account's stored files. */
  deleteUserFiles: (userId: string, includeUploads: boolean) => Effect.Effect<void, never, R>;
  /** Announces a new thread in a chat channel, when configured. Best effort. */
  announce?: (thread: {
    id: string;
    title: string;
    board: string;
    author: string;
    tags: readonly string[];
  }) => Effect.Effect<void, never, R>;
  config: ClientConfig;
}

/** What the HttpApi needs from the platform; files are never served from here. */
export const apiPlatform = Layer.mergeAll(
  Etag.layer,
  Path.layer,
  Layer.succeed(HttpPlatform.HttpPlatform, {
    platform: "web",
    compression: {
      algorithms: new Set<HttpPlatform.CompressionAlgorithm>(),
      compressResponse: (response) => Effect.succeed(response),
    },
    fileResponse: () => Effect.die("HttpPlatform.fileResponse not supported"),
    fileWebResponse: () => Effect.die("HttpPlatform.fileWebResponse not supported"),
  }),
);

/** The API's OpenAPI 3.1 description, served at /api/openapi.json (docs at /api/docs). */
export const openApiSpec = () => {
  const spec = OpenApi.fromApi(CommunityApi);
  return { ...spec, info: { ...spec.info, title: "Community API", version: "1" } };
};

/** A small page that renders the spec with Scalar's API reference. */
export const apiDocsHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Community API</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head>
  <body>
    <script id="api-reference" data-url="/api/openapi.json"></script>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
  </body>
</html>
`;

const headersOf = (request: HttpServerRequest.HttpServerRequest) => new Headers(request.headers);
const langOf = (request: HttpServerRequest.HttpServerRequest) =>
  langFrom(request.headers["accept-language"]);

export const makeApiLayer = <R>(deps: ApiDeps<R>) => {
  /** Everything a handler needs for one request. */
  const context = (request: HttpServerRequest.HttpServerRequest, hooks?: RepoHooks) =>
    Effect.gen(function* () {
      const lang = langOf(request);
      const m: Messages = messages(lang);
      const repo = yield* deps.repo(lang, hooks);
      const viewer = yield* deps.viewer(headersOf(request));
      return { m, repo, viewer };
    });

  /** The signed-in user, or 401. */
  const signedIn = (request: HttpServerRequest.HttpServerRequest, hooks?: RepoHooks) =>
    Effect.gen(function* () {
      const ctx = yield* context(request, hooks);
      const user = yield* requireActor(ctx.viewer, ctx.m("signIn"));
      return { ...ctx, user };
    });

  /** Counts a write; 429 when the user is over budget. */
  const write = (user: Actor, m: Messages) =>
    deps
      .allowWrite(user)
      .pipe(
        Effect.flatMap((ok) =>
          ok ? Effect.void : Effect.fail(new TooManyRequests({ message: m("slowDown") })),
        ),
      );

  /** New members (no posts yet) must pass Turnstile, when it's configured. */
  const human = (
    ctx: { user: Actor; repo: Repo; m: Messages },
    token: string | undefined,
    request: HttpServerRequest.HttpServerRequest,
  ) =>
    Effect.gen(function* () {
      if (!deps.verifyHuman) return;
      if ((yield* ctx.repo.postCountOf(ctx.user.id)) > 0) return;
      if (!(yield* deps.verifyHuman(token, request.headers["cf-connecting-ip"]))) {
        return yield* Effect.fail(new Forbidden({ message: ctx.m("verifyFirst") }));
      }
    });

  /** Collects notifications a repo call creates, then pushes them. */
  const notifying = () => {
    const events: NotifyEvent[] = [];
    const push = Effect.suspend(() =>
      deps.deliverPush(
        events.map((e) => ({
          userId: e.userId,
          title: e.actorName,
          body: e.threadTitle,
          url: `/t/${e.threadId}#p-${e.postId}`,
          tag: `thread-${e.threadId}`,
        })),
      ),
    );
    return { hooks: { onNotify: (e: NotifyEvent[]) => events.push(...e) }, push };
  };

  const boards = HttpApiBuilder.group(CommunityApi, "boards", (h) =>
    h
      .handle("list", ({ request }) =>
        Effect.gen(function* () {
          return yield* (yield* context(request)).repo.listBoards();
        }),
      )
      .handle("get", ({ params, query, request }) =>
        Effect.gen(function* () {
          const { repo, viewer } = yield* context(request);
          return yield* repo.getBoard(params.slug, viewer, query.cursor, query.tag || undefined);
        }),
      )
      .handle("create", ({ payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.createBoard(user, payload);
        }),
      )
      .handle("update", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.updateBoard(user, params.slug, payload);
        }),
      )
      .handle("delete", ({ params, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          yield* repo.deleteBoard(user, params.slug);
        }),
      )
      .handle("reorder", ({ payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.reorderBoards(user, payload.slugs);
        }),
      )
      .handle("markRead", ({ params, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          yield* repo.markBoardRead(user, params.slug);
        }),
      ),
  );

  const threads = HttpApiBuilder.group(CommunityApi, "threads", (h) =>
    h
      .handle("feed", ({ query, request }) =>
        Effect.gen(function* () {
          const { repo, viewer } = yield* context(request);
          return yield* repo.listFeed(viewer, {
            filter: query.filter,
            tag: query.tag,
            cursor: query.cursor,
          });
        }),
      )
      .handle("tags", ({ request }) =>
        Effect.gen(function* () {
          return yield* (yield* context(request)).repo.listTags();
        }),
      )
      .handle("get", ({ params, query, request }) =>
        Effect.gen(function* () {
          const { repo, viewer } = yield* context(request);
          return yield* repo.getThread(params.id, viewer, query.cursor);
        }),
      )
      .handle("create", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const n = notifying();
          const ctx = yield* signedIn(request, n.hooks);
          yield* write(ctx.user, ctx.m);
          yield* human(ctx, payload.turnstileToken, request);
          const thread = yield* ctx.repo.createThread(ctx.user, params.slug, payload);
          yield* n.push;
          if (deps.announce) {
            yield* deps.announce({
              id: thread.id,
              title: thread.title,
              board: params.slug,
              author: ctx.user.name,
              tags: thread.tags,
            });
          }
          return thread;
        }),
      )
      .handle("update", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          const thread = yield* repo.updateThread(user, params.id, payload);
          yield* deps.broadcast(thread.id, { type: "thread" });
          return thread;
        }),
      )
      .handle("delete", ({ params, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          yield* repo.deleteThread(user, params.id);
          yield* deps.broadcast(params.id, { type: "thread-deleted" });
        }),
      )
      .handle("moderate", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          const thread = yield* repo.moderateThread(user, params.id, payload);
          yield* deps.broadcast(thread.id, { type: "thread" });
          return thread;
        }),
      )
      .handle("move", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          const thread = yield* repo.moveThread(user, params.id, payload.boardSlug);
          yield* deps.broadcast(thread.id, { type: "thread" });
          return thread;
        }),
      )
      .handle("merge", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          const target = yield* repo.mergeThread(user, params.id, payload.targetThreadId);
          yield* deps.broadcast(params.id, { type: "thread-deleted" });
          yield* deps.broadcast(target.id, { type: "thread" });
          return target;
        }),
      )
      .handle("subscribe", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.setSubscription(user, params.id, payload.subscribed);
        }),
      )
      .handle("vote", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          const poll = yield* repo.vote(user, params.id, payload.optionIds);
          yield* deps.broadcast(params.id, { type: "thread" });
          return poll;
        }),
      )
      .handle("closePoll", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          const poll = yield* repo.closePoll(user, params.id, payload.closed);
          yield* deps.broadcast(params.id, { type: "thread" });
          return poll;
        }),
      )
      .handle("solve", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          const thread = yield* repo.solveThread(user, params.id, payload.postId);
          yield* deps.broadcast(thread.id, { type: "thread" });
          return thread;
        }),
      )
      .handle("bookmark", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.setBookmark(user, params.id, payload.bookmarked);
        }),
      ),
  );

  const posts = HttpApiBuilder.group(CommunityApi, "posts", (h) =>
    h
      .handle("create", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const n = notifying();
          const ctx = yield* signedIn(request, n.hooks);
          yield* write(ctx.user, ctx.m);
          yield* human(ctx, payload.turnstileToken, request);
          const post = yield* ctx.repo.createPost(ctx.user, params.id, payload.body);
          yield* deps.broadcast(post.threadId, { type: "post", postId: post.id });
          yield* n.push;
          return post;
        }),
      )
      .handle("get", ({ params, request }) =>
        Effect.gen(function* () {
          const { repo, viewer } = yield* context(request);
          return yield* repo.getPost(params.id, viewer);
        }),
      )
      .handle("update", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          const post = yield* repo.updatePost(user, params.id, payload.body);
          yield* deps.broadcast(post.threadId, { type: "post", postId: post.id });
          return post;
        }),
      )
      .handle("delete", ({ params, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          const threadId = yield* repo.deletePost(user, params.id);
          yield* deps.broadcast(threadId, { type: "post-deleted", postId: params.id });
        }),
      )
      .handle("react", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user, m } = yield* signedIn(request);
          yield* write(user, m);
          const result = yield* repo.toggleReaction(user, params.id, payload.emoji);
          yield* deps.broadcast(result.threadId, { type: "post", postId: params.id });
          return result.reactions;
        }),
      )
      .handle("revisions", ({ params, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.revisions(user, params.id);
        }),
      )
      .handle("report", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user, m } = yield* signedIn(request);
          yield* write(user, m);
          yield* repo.reportPost(user, params.id, payload.reason);
        }),
      ),
  );

  const users = HttpApiBuilder.group(CommunityApi, "users", (h) =>
    h
      .handle("me", ({ request }) =>
        Effect.gen(function* () {
          const { repo, viewer } = yield* context(request);
          return viewer ? yield* repo.me(viewer) : null;
        }),
      )
      .handle("suggest", ({ query, request }) =>
        Effect.gen(function* () {
          return yield* (yield* context(request)).repo.suggestUsers(query.q);
        }),
      )
      .handle("get", ({ params, request }) =>
        Effect.gen(function* () {
          const { repo, viewer } = yield* context(request);
          return yield* repo.getUser(params.id, viewer);
        }),
      )
      .handle("setRole", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.setRole(user, params.id, payload.role);
        }),
      )
      .handle("ban", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.banUser(user, params.id, payload);
        }),
      )
      .handle("unban", ({ params, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          yield* repo.unbanUser(user, params.id);
        }),
      )
      .handle("settings", ({ payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.updateSettings(user, payload);
        }),
      )
      .handle("block", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          yield* repo.setBlocked(user, params.id, payload.blocked);
        }),
      )
      .handle("bookmarks", ({ request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.listBookmarks(user);
        }),
      )
      .handle("onboard", ({ payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.onboard(user, payload);
        }),
      ),
  );

  const notifications = HttpApiBuilder.group(CommunityApi, "notifications", (h) =>
    h
      .handle("list", ({ request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.listNotifications(user);
        }),
      )
      .handle("markRead", ({ payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          yield* repo.markNotificationsRead(user, payload.ids);
        }),
      ),
  );

  const reports = HttpApiBuilder.group(CommunityApi, "reports", (h) =>
    h
      .handle("list", ({ request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.listReports(user);
        }),
      )
      .handle("resolve", ({ params, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          yield* repo.resolveReport(user, params.id);
        }),
      ),
  );

  const search = HttpApiBuilder.group(CommunityApi, "search", (h) =>
    h.handle("search", ({ query, request }) =>
      Effect.gen(function* () {
        const { repo } = yield* context(request);
        return yield* repo.search(query.q, {
          board: query.board || undefined,
          authorId: query.author || undefined,
          tag: query.tag || undefined,
          solved: query.solved === undefined ? undefined : query.solved === "true",
        });
      }),
    ),
  );

  const account = HttpApiBuilder.group(CommunityApi, "account", (h) =>
    h
      .handle("export", ({ request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.exportAccount(user);
        }),
      )
      .handle("delete", ({ payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          yield* repo.deleteAccount(user, payload.deleteContent);
          yield* deps.deleteUserFiles(user.id, payload.deleteContent);
        }),
      )
      .handle("pushSubscribe", ({ payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          yield* repo.savePushSubscription(user, payload);
        }),
      )
      .handle("pushUnsubscribe", ({ payload, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          yield* repo.deletePushSubscription(payload.endpoint, user);
        }),
      ),
  );

  const site = HttpApiBuilder.group(CommunityApi, "site", (h) =>
    h
      .handle("config", () => Effect.succeed(deps.config))
      .handle("stats", ({ request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.stats(user);
        }),
      )
      .handle("modLog", ({ request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.listModLog(user);
        }),
      ),
  );

  /** Pushes and broadcasts a new private message. */
  const deliverMessage = (
    pending: { userId: string; actorName: string; conversationId: string }[],
    messageId: string,
    body: string,
  ) =>
    Effect.gen(function* () {
      for (const p of pending) {
        yield* deps.broadcast(`dm:${p.conversationId}`, { type: "message", messageId });
        yield* deps.deliverPush([
          {
            userId: p.userId,
            title: p.actorName,
            body: body.slice(0, 120),
            url: `/messages/${p.conversationId}`,
            tag: `dm-${p.conversationId}`,
          },
        ]);
      }
    });

  const messagesGroup = HttpApiBuilder.group(CommunityApi, "messages", (h) =>
    h
      .handle("list", ({ request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.listConversations(user);
        }),
      )
      .handle("start", ({ payload, request }) =>
        Effect.gen(function* () {
          const pending: { userId: string; actorName: string; conversationId: string }[] = [];
          const { repo, user, m } = yield* signedIn(request, { onMessage: (e) => pending.push(e) });
          yield* write(user, m);
          const page = yield* repo.startConversation(user, payload.userId, payload.body);
          yield* deliverMessage(pending, page.messages.at(-1)?.id ?? "", payload.body);
          return page;
        }),
      )
      .handle("get", ({ params, query, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          return yield* repo.getConversation(user, params.id, query.cursor);
        }),
      )
      .handle("send", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const pending: { userId: string; actorName: string; conversationId: string }[] = [];
          const { repo, user, m } = yield* signedIn(request, { onMessage: (e) => pending.push(e) });
          yield* write(user, m);
          const message = yield* repo.sendMessage(user, params.id, payload.body);
          yield* deliverMessage(pending, message.id, payload.body);
          return message;
        }),
      )
      .handle("report", ({ params, payload, request }) =>
        Effect.gen(function* () {
          const { repo, user, m } = yield* signedIn(request);
          yield* write(user, m);
          yield* repo.reportMessage(user, params.id, payload.reason);
        }),
      )
      .handle("delete", ({ params, request }) =>
        Effect.gen(function* () {
          const { repo, user } = yield* signedIn(request);
          const conversationId = yield* repo.deleteMessage(user, params.id);
          yield* deps.broadcast(`dm:${conversationId}`, { type: "message", messageId: params.id });
        }),
      ),
  );

  return HttpApiBuilder.layer(CommunityApi).pipe(
    Layer.provide([
      boards,
      threads,
      posts,
      users,
      notifications,
      reports,
      search,
      account,
      site,
      messagesGroup,
    ]),
  );
};
