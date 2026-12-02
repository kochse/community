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
import { ClientConfig, CommunityApi, Forbidden, TooManyRequests } from "./domain.ts";
import { renderRss } from "./feed.ts";
import { type LiveEvent, ThreadRoom } from "./live.ts";
import { renderDigest, sendMail } from "./mail.ts";
import { type Actor, type D1Like, makeRepo, type NotifyEvent, requireActor } from "./repo.ts";
import { verifyTurnstile } from "./turnstile.ts";
import { unfurlGitHub } from "./unfurl.ts";
import { sendPush, type VapidKeys } from "./webpush.ts";
import { Avatars, Uploads } from "./storage.ts";

const HttpPlatformStub = Layer.succeed(HttpPlatform.HttpPlatform, {
  platform: "web",
  compression: {
    algorithms: new Set<HttpPlatform.CompressionAlgorithm>(),
    compressResponse: (response) => Effect.succeed(response),
  },
  fileResponse: () => Effect.die("HttpPlatform.fileResponse not supported"),
  fileWebResponse: () => Effect.die("HttpPlatform.fileWebResponse not supported"),
});

const json = (status: number, body: unknown) =>
  HttpServerResponse.fromWeb(Response.json(body, { status }));

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const AVATAR_PREFIX = "/api/avatars/";
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const UPLOAD_PREFIX = "/api/uploads/";
const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
/** An optional setting: empty when not configured. */
const optional = (name: string) => Config.String(name).pipe(Config.withDefault(""));
/** fetch with a 5 s timeout, for best-effort calls. */
const timedFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, signal: AbortSignal.timeout(5000) });
const LIVE_PATH = /^\/api\/threads\/([^/]+)\/live$/;

type ImageUpload =
  | { ok: true; body: ArrayBuffer; contentType: string }
  | { ok: false; response: HttpServerResponse.HttpServerResponse };
const rejectImage = (response: HttpServerResponse.HttpServerResponse): ImageUpload => ({
  ok: false,
  response,
});

/** Reads a raw image upload from the request body, checking type and size. */
const readImage = (webRequest: Request, maxBytes: number) =>
  Effect.gen(function* () {
    const contentType = (webRequest.headers.get("content-type") ?? "").split(";")[0]!.trim();
    if (!IMAGE_TYPES.has(contentType)) {
      return rejectImage(json(415, { message: "Use a PNG, JPEG, WebP or GIF image." }));
    }
    const tooBig = json(413, { message: `Image must be ${maxBytes / 1024 / 1024} MB or smaller.` });
    if (Number(webRequest.headers.get("content-length") ?? 0) > maxBytes) {
      return rejectImage(tooBig);
    }
    const body = yield* Effect.promise(() => webRequest.arrayBuffer());
    if (body.byteLength === 0) return rejectImage(json(400, { message: "Empty upload." }));
    if (body.byteLength > maxBytes) return rejectImage(tooBig);
    const accepted: ImageUpload = { ok: true, body, contentType };
    return accepted;
  });

export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  { main: import.meta.url },
  Effect.gen(function* () {
    const db = yield* Cloudflare.D1.QueryDatabase(Database);
    const avatars = yield* Cloudflare.R2.ReadWriteBucket(Avatars);
    const uploads = yield* Cloudflare.R2.ReadWriteBucket(Uploads);
    const rooms = yield* ThreadRoom;
    // Writes (threads, posts, reactions, reports, uploads) per user.
    const writeLimit = yield* Cloudflare.RateLimit("WRITE_LIMIT", {
      namespaceId: 1001,
      simple: { limit: 20, period: 60 },
    });

    // Secrets — read from `.env` / the environment at deploy time, bound as Worker secrets.
    const authSecret = yield* Config.Redacted("BETTER_AUTH_SECRET");
    const googleClientId = yield* Config.String("GOOGLE_CLIENT_ID");
    const googleClientSecret = yield* Config.Redacted("GOOGLE_CLIENT_SECRET");
    /** Comma-separated emails of administrators (who can create boards and appoint moderators). */
    const adminEmails = yield* Config.String("ADMIN_EMAILS").pipe(Config.withDefault(""));
    const admins = new Set(
      adminEmails
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    );
    // Optional integrations: each is off unless its settings are present.
    const siteUrl = (yield* optional("SITE_URL")).replace(/\/$/, "") || "https://community.cagx.de";
    const githubClientId = yield* optional("GITHUB_CLIENT_ID");
    const githubClientSecret = yield* optional("GITHUB_CLIENT_SECRET");
    const turnstileSiteKey = yield* optional("TURNSTILE_SITE_KEY");
    const turnstileSecret = yield* optional("TURNSTILE_SECRET_KEY");
    const vapidPublicKey = yield* optional("VAPID_PUBLIC_KEY");
    const vapidPrivateKey = yield* optional("VAPID_PRIVATE_KEY");
    const vapidSubject = yield* optional("VAPID_SUBJECT");
    const resendApiKey = yield* optional("RESEND_API_KEY");
    const mailFrom = yield* optional("MAIL_FROM");
    const vapid: VapidKeys | null =
      vapidPublicKey && vapidPrivateKey
        ? {
            publicKey: vapidPublicKey,
            privateKey: vapidPrivateKey,
            subject: vapidSubject || `mailto:noreply@${new URL(siteUrl).hostname}`,
          }
        : null;
    const mail = resendApiKey && mailFrom ? { apiKey: resendApiKey, from: mailFrom } : null;

    let authInstance: Auth | undefined;
    const getAuth = db.raw.pipe(
      Effect.map(
        (raw) =>
          (authInstance ??= makeAuth({
            db: raw,
            secret: Redacted.value(authSecret),
            googleClientId,
            googleClientSecret: Redacted.value(googleClientSecret),
            githubClientId: githubClientId || undefined,
            githubClientSecret: githubClientSecret || undefined,
          })),
      ),
    );

    const getRepo = db.raw.pipe(
      Effect.map((raw) => makeRepo(raw as unknown as D1Like, { adminEmails: admins })),
    );

    /** A repo that collects the notifications it creates into `events`. */
    const getNotifyingRepo = (events: NotifyEvent[]) =>
      db.raw.pipe(
        Effect.map((raw) =>
          makeRepo(raw as unknown as D1Like, {
            adminEmails: admins,
            onNotify: (e) => events.push(...e),
          }),
        ),
      );

    /** Sends web pushes for new notifications. Best effort, bounded by a timeout. */
    const deliverPush = (events: readonly NotifyEvent[]) =>
      Effect.gen(function* () {
        if (!vapid || events.length === 0) return;
        const repo = yield* getRepo;
        const subs = yield* repo.pushSubscriptionsFor([...new Set(events.map((e) => e.userId))]);
        const gone = yield* Effect.promise(() =>
          Promise.all(
            subs.flatMap((sub) =>
              events
                .filter((e) => e.userId === sub.user_id)
                .map(async (e) => {
                  const result = await sendPush(
                    sub,
                    {
                      title:
                        e.kind === "mention"
                          ? `${e.actorName} mentioned you`
                          : `${e.actorName} replied`,
                      body: e.threadTitle,
                      url: `/t/${e.threadId}#p-${e.postId}`,
                      tag: `thread-${e.threadId}`,
                    },
                    vapid,
                    timedFetch,
                  ).catch(() => "failed" as const);
                  return result === "gone" ? sub.endpoint : null;
                }),
            ),
          ),
        );
        for (const endpoint of new Set(gone)) {
          if (endpoint) yield* repo.deletePushSubscription(endpoint);
        }
      });

    /** New members (no posts yet) must pass Turnstile, when it's configured. */
    const requireHuman = (
      user: Actor,
      token: string | undefined,
      request: HttpServerRequest.HttpServerRequest,
    ) =>
      Effect.gen(function* () {
        if (!turnstileSecret) return;
        if ((yield* (yield* getRepo).postCountOf(user.id)) > 0) return;
        const ip = request.headers["cf-connecting-ip"];
        if (!(yield* Effect.promise(() => verifyTurnstile(turnstileSecret, token, ip)))) {
          return yield* Effect.fail(
            new Forbidden({ message: "Please complete the verification before your first post." }),
          );
        }
      });

    /** The signed-in user, if any. */
    const viewerOf = (headers: Headers) =>
      Effect.gen(function* () {
        const betterAuth = yield* getAuth;
        const session = yield* Effect.promise(() => betterAuth.api.getSession({ headers }));
        return session ? (session.user satisfies Actor as Actor) : null;
      });
    const viewer = (request: HttpServerRequest.HttpServerRequest) =>
      viewerOf(new Headers(request.headers));
    const actor = (request: HttpServerRequest.HttpServerRequest, message?: string) =>
      viewer(request).pipe(Effect.flatMap((v) => requireActor(v, message)));

    /** Counts a write against the user's budget. Fails open if the limiter itself errors. */
    const allowWrite = (user: Actor) =>
      writeLimit.limit({ key: user.id }).pipe(
        Effect.orElseSucceed(() => ({ success: true })),
        Effect.flatMap(({ success }) =>
          success
            ? Effect.void
            : Effect.fail(new TooManyRequests({ message: "Slow down — try again in a minute." })),
        ),
      );

    /** Tells everyone watching a thread that something changed. Best effort. */
    const broadcast = (threadId: string, event: LiveEvent) =>
      rooms.getByName(threadId).broadcast(event).pipe(Effect.ignore);

    const boards = HttpApiBuilder.group(CommunityApi, "boards", (h) =>
      h
        .handle("list", () => getRepo.pipe(Effect.flatMap((repo) => repo.listBoards())))
        .handle("get", ({ params, query, request }) =>
          Effect.gen(function* () {
            const repo = yield* getRepo;
            return yield* repo.getBoard(
              params.slug,
              yield* viewer(request),
              query.cursor,
              query.tag,
            );
          }),
        )
        .handle("create", ({ payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to create a board.");
            return yield* (yield* getRepo).createBoard(user, payload);
          }),
        )
        .handle("update", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to edit boards.");
            return yield* (yield* getRepo).updateBoard(user, params.slug, payload);
          }),
        )
        .handle("delete", ({ params, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to delete boards.");
            yield* (yield* getRepo).deleteBoard(user, params.slug);
          }),
        )
        .handle("reorder", ({ payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to reorder boards.");
            return yield* (yield* getRepo).reorderBoards(user, payload.slugs);
          }),
        ),
    );

    const threads = HttpApiBuilder.group(CommunityApi, "threads", (h) =>
      h
        .handle("feed", ({ query, request }) =>
          Effect.gen(function* () {
            const repo = yield* getRepo;
            return yield* repo.listFeed(yield* viewer(request), {
              filter: query.filter,
              tag: query.tag,
              cursor: query.cursor,
            });
          }),
        )
        .handle("tags", () => getRepo.pipe(Effect.flatMap((repo) => repo.listTags())))
        .handle("get", ({ params, query, request }) =>
          Effect.gen(function* () {
            const repo = yield* getRepo;
            return yield* repo.getThread(params.id, yield* viewer(request), query.cursor);
          }),
        )
        .handle("create", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request);
            yield* allowWrite(user);
            yield* requireHuman(user, payload.turnstileToken, request);
            const events: NotifyEvent[] = [];
            const thread = yield* (yield* getNotifyingRepo(events)).createThread(
              user,
              params.slug,
              payload,
            );
            yield* deliverPush(events);
            return thread;
          }),
        )
        .handle("update", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to edit.");
            const thread = yield* (yield* getRepo).updateThread(user, params.id, payload);
            yield* broadcast(thread.id, { type: "thread" });
            return thread;
          }),
        )
        .handle("delete", ({ params, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to delete.");
            yield* (yield* getRepo).deleteThread(user, params.id);
            yield* broadcast(params.id, { type: "thread-deleted" });
          }),
        )
        .handle("moderate", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to moderate.");
            const thread = yield* (yield* getRepo).moderateThread(user, params.id, payload);
            yield* broadcast(thread.id, { type: "thread" });
            return thread;
          }),
        )
        .handle("subscribe", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to follow threads.");
            return yield* (yield* getRepo).setSubscription(user, params.id, payload.subscribed);
          }),
        )
        .handle("solve", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to mark an answer.");
            const thread = yield* (yield* getRepo).solveThread(user, params.id, payload.postId);
            yield* broadcast(thread.id, { type: "thread" });
            return thread;
          }),
        ),
    );

    const posts = HttpApiBuilder.group(CommunityApi, "posts", (h) =>
      h
        .handle("create", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request);
            yield* allowWrite(user);
            yield* requireHuman(user, payload.turnstileToken, request);
            const events: NotifyEvent[] = [];
            const post = yield* (yield* getNotifyingRepo(events)).createPost(
              user,
              params.id,
              payload.body,
            );
            yield* broadcast(post.threadId, { type: "post", postId: post.id });
            yield* deliverPush(events);
            return post;
          }),
        )
        .handle("get", ({ params, request }) =>
          Effect.gen(function* () {
            const repo = yield* getRepo;
            return yield* repo.getPost(params.id, yield* viewer(request));
          }),
        )
        .handle("update", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to edit.");
            const post = yield* (yield* getRepo).updatePost(user, params.id, payload.body);
            yield* broadcast(post.threadId, { type: "post", postId: post.id });
            return post;
          }),
        )
        .handle("delete", ({ params, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to delete.");
            const threadId = yield* (yield* getRepo).deletePost(user, params.id);
            yield* broadcast(threadId, { type: "post-deleted", postId: params.id });
          }),
        )
        .handle("react", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to react.");
            yield* allowWrite(user);
            const result = yield* (yield* getRepo).toggleReaction(user, params.id, payload.emoji);
            yield* broadcast(result.threadId, { type: "post", postId: params.id });
            return result.reactions;
          }),
        )
        .handle("report", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to report.");
            yield* allowWrite(user);
            yield* (yield* getRepo).reportPost(user, params.id, payload.reason);
          }),
        ),
    );

    const users = HttpApiBuilder.group(CommunityApi, "users", (h) =>
      h
        .handle("me", ({ request }) =>
          Effect.gen(function* () {
            const user = yield* viewer(request);
            return user ? yield* (yield* getRepo).me(user) : null;
          }),
        )
        .handle("suggest", ({ query }) =>
          getRepo.pipe(Effect.flatMap((repo) => repo.suggestUsers(query.q))),
        )
        .handle("get", ({ params, request }) =>
          Effect.gen(function* () {
            const repo = yield* getRepo;
            return yield* repo.getUser(params.id, yield* viewer(request));
          }),
        )
        .handle("setRole", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to change roles.");
            return yield* (yield* getRepo).setRole(user, params.id, payload.role);
          }),
        )
        .handle("ban", ({ params, payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to moderate.");
            return yield* (yield* getRepo).banUser(user, params.id, payload);
          }),
        )
        .handle("unban", ({ params, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to moderate.");
            yield* (yield* getRepo).unbanUser(user, params.id);
          }),
        )
        .handle("settings", ({ payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to change settings.");
            return yield* (yield* getRepo).updateSettings(user, payload);
          }),
        ),
    );

    /** Deletes every object under `prefix` in a bucket. */
    const deletePrefix = (bucketRaw: typeof avatars.raw, prefix: string) =>
      Effect.gen(function* () {
        const bucket = yield* bucketRaw;
        yield* Effect.promise(async () => {
          let cursor: string | undefined;
          do {
            const page = await bucket.list({ prefix, cursor });
            if (page.objects.length) await bucket.delete(page.objects.map((o) => o.key));
            cursor = page.truncated ? page.cursor : undefined;
          } while (cursor);
        });
      });

    const account = HttpApiBuilder.group(CommunityApi, "account", (h) =>
      h
        .handle("export", ({ request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to export your data.");
            return yield* (yield* getRepo).exportAccount(user);
          }),
        )
        .handle("delete", ({ payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to delete your account.");
            yield* (yield* getRepo).deleteAccount(user, payload.deleteContent);
            yield* deletePrefix(avatars.raw, `${user.id}/`);
            // Images in kept posts stay; with the content gone, so are they.
            if (payload.deleteContent) yield* deletePrefix(uploads.raw, `${user.id}/`);
          }),
        )
        .handle("pushSubscribe", ({ payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to get notifications.");
            yield* (yield* getRepo).savePushSubscription(user, payload);
          }),
        )
        .handle("pushUnsubscribe", ({ payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to change notifications.");
            yield* (yield* getRepo).deletePushSubscription(payload.endpoint, user);
          }),
        ),
    );

    const site = HttpApiBuilder.group(CommunityApi, "site", (h) =>
      h
        .handle("config", () =>
          Effect.succeed(
            new ClientConfig({
              turnstileSiteKey: turnstileSecret && turnstileSiteKey ? turnstileSiteKey : null,
              vapidPublicKey: vapid?.publicKey ?? null,
              emailEnabled: mail !== null,
              githubAuth: Boolean(githubClientId && githubClientSecret),
            }),
          ),
        )
        .handle("stats", ({ request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to see stats.");
            return yield* (yield* getRepo).stats(user);
          }),
        ),
    );

    // Daily: delete uploaded images that no post uses (after a day, so drafts can still use them).
    yield* Cloudflare.Workers.cron("17 3 * * *", () =>
      Effect.gen(function* () {
        const repo = yield* getRepo;
        const bucket = yield* uploads.raw;
        const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
        for (let round = 0; round < 10; round++) {
          const keys = yield* repo.orphanedUploads(dayAgo);
          if (keys.length === 0) break;
          yield* Effect.promise(() => bucket.delete(keys));
          yield* repo.forgetUploads(keys);
        }
      }),
    );

    // Weekly (Monday morning): email digests of unread notifications, for users who opted in.
    yield* Cloudflare.Workers.cron("41 6 * * 1", () =>
      Effect.gen(function* () {
        if (!mail) return;
        const repo = yield* getRepo;
        for (const { user, items } of yield* repo.pendingDigests()) {
          const message = renderDigest(user.name, items, siteUrl);
          const sent = yield* Effect.promise(() =>
            sendMail(mail, { to: user.email, ...message }).catch(() => false),
          );
          if (sent) yield* repo.markDigestSent(user.id);
        }
      }),
    );

    const notifications = HttpApiBuilder.group(CommunityApi, "notifications", (h) =>
      h
        .handle("list", ({ request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to see notifications.");
            return yield* (yield* getRepo).listNotifications(user);
          }),
        )
        .handle("markRead", ({ payload, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to see notifications.");
            yield* (yield* getRepo).markNotificationsRead(user, payload.ids);
          }),
        ),
    );

    const reports = HttpApiBuilder.group(CommunityApi, "reports", (h) =>
      h
        .handle("list", ({ request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to moderate.");
            return yield* (yield* getRepo).listReports(user);
          }),
        )
        .handle("resolve", ({ params, request }) =>
          Effect.gen(function* () {
            const user = yield* actor(request, "Sign in to moderate.");
            yield* (yield* getRepo).resolveReport(user, params.id);
          }),
        ),
    );

    const search = HttpApiBuilder.group(CommunityApi, "search", (h) =>
      h.handle("search", ({ query }) =>
        getRepo.pipe(
          Effect.flatMap((repo) =>
            repo.search(query.q, {
              board: query.board || undefined,
              authorId: query.author || undefined,
              solved: query.solved === undefined ? undefined : query.solved === "true",
              tag: query.tag || undefined,
            }),
          ),
        ),
      ),
    );

    const api = yield* HttpRouter.toHttpEffect(
      HttpApiBuilder.layer(CommunityApi).pipe(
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
        ]),
        Layer.provide([Etag.layer, HttpPlatformStub, Path.layer]),
        Layer.provide(
          HttpRouter.cors({
            allowedOrigins: ["*"],
            allowedMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allowedHeaders: ["Content-Type"],
          }),
        ),
      ),
    );

    /** `POST /api/profile/avatar` — raw image body; stores it and points the user's image at it. */
    const uploadAvatar = (webRequest: Request) =>
      Effect.gen(function* () {
        const betterAuth = yield* getAuth;
        const session = yield* Effect.promise(() =>
          betterAuth.api.getSession({ headers: webRequest.headers }),
        );
        if (!session) return json(401, { message: "Sign in to change your picture." });
        const image = yield* readImage(webRequest, AVATAR_MAX_BYTES);
        if (!image.ok) return image.response;

        const bucket = yield* avatars.raw;
        const key = `${session.user.id}/${crypto.randomUUID()}`;
        yield* Effect.promise(() =>
          bucket.put(key, image.body, { httpMetadata: { contentType: image.contentType } }),
        );
        const url = `${AVATAR_PREFIX}${key}`;
        yield* Effect.promise(() =>
          betterAuth.api.updateUser({ body: { image: url }, headers: webRequest.headers }),
        );

        // Drop the previous upload, if it was one of ours.
        const previous = session.user.image;
        if (previous?.startsWith(`${AVATAR_PREFIX}${session.user.id}/`)) {
          yield* Effect.promise(() => bucket.delete(previous.slice(AVATAR_PREFIX.length)));
        }
        return json(200, { image: url });
      });

    /** `POST /api/uploads` — raw image body for a post; returns its URL. */
    const uploadImage = (webRequest: Request) =>
      Effect.gen(function* () {
        const user = yield* viewerOf(webRequest.headers);
        if (!user) return json(401, { message: "Sign in to upload images." });
        const limited = yield* allowWrite(user).pipe(
          Effect.as(false),
          Effect.catchTag("TooManyRequests", () => Effect.succeed(true)),
        );
        if (limited) return json(429, { message: "Slow down — try again in a minute." });
        const repo = yield* getRepo;
        const banned = yield* repo.ensureCanWrite(user).pipe(
          Effect.as(null),
          Effect.catchTag("Forbidden", (e) => Effect.succeed(e.message)),
        );
        if (banned) return json(403, { message: banned });
        const image = yield* readImage(webRequest, UPLOAD_MAX_BYTES);
        if (!image.ok) return image.response;

        const bucket = yield* uploads.raw;
        const key = `${user.id}/${crypto.randomUUID()}`;
        yield* Effect.promise(() =>
          bucket.put(key, image.body, { httpMetadata: { contentType: image.contentType } }),
        );
        yield* repo.recordUpload(user, key);
        return json(201, { url: `${UPLOAD_PREFIX}${key}` });
      });

    /** Serves an image from a bucket. Keys are never reused, so cache forever. */
    const serveImage = (bucketRaw: typeof avatars.raw, key: string) =>
      Effect.gen(function* () {
        const bucket = yield* bucketRaw;
        const object = yield* Effect.promise(() => bucket.get(key));
        if (!object) return HttpServerResponse.fromWeb(new Response("Not found", { status: 404 }));
        return HttpServerResponse.fromWeb(
          new Response(object.body as unknown as ReadableStream, {
            headers: {
              "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
              "cache-control": "public, max-age=31536000, immutable",
              etag: object.httpEtag,
              "x-content-type-options": "nosniff",
              "content-security-policy": "default-src 'none'",
            },
          }),
        );
      });

    /** `GET /api/threads/:id/live` — WebSocket for live updates, served by the thread's room. */
    const live = (request: HttpServerRequest.HttpServerRequest, threadId: string) =>
      Effect.gen(function* () {
        if (request.headers["upgrade"]?.toLowerCase() !== "websocket") {
          return json(426, { message: "Expected a WebSocket upgrade." });
        }
        const repo = yield* getRepo;
        const exists = yield* repo.findThread(threadId).pipe(
          Effect.as(true),
          Effect.catchTag("NotFound", () => Effect.succeed(false)),
        );
        if (!exists) return json(404, { message: "Thread not found." });
        return yield* rooms.getByName(threadId).fetch(request);
      });

    /** Serves an RSS 2.0 XML feed for the whole community or a single board. */
    const serveRss = (boardSlug?: string) =>
      Effect.gen(function* () {
        const repo = yield* getRepo;
        const result = yield* repo
          .rssItems(boardSlug)
          .pipe(Effect.catchTag("NotFound", () => Effect.succeed(null)));
        if (!result) return HttpServerResponse.fromWeb(new Response("Not found", { status: 404 }));
        const xml = renderRss({
          title: result.board ? `${result.board.name} · Community` : "Community",
          description: result.board
            ? result.board.description || result.board.name
            : "Latest threads",
          siteUrl,
          linkUrl: result.board ? `${siteUrl}/b/${result.board.slug}` : siteUrl,
          feedUrl: result.board
            ? `${siteUrl}/b/${result.board.slug}/feed.xml`
            : `${siteUrl}/feed.xml`,
          items: result.items,
        });
        return HttpServerResponse.fromWeb(
          new Response(xml, {
            headers: {
              "content-type": "application/rss+xml; charset=utf-8",
              "cache-control": "public, max-age=300",
            },
          }),
        );
      });

    /** `GET /api/unfurl?url=...` — lightweight preview for public GitHub repo/issue/PR URLs. */
    const serveUnfurl = (rawUrl: string | null) =>
      Effect.gen(function* () {
        if (!rawUrl) return json(400, { message: "Missing url." });
        const preview = yield* Effect.promise(() =>
          unfurlGitHub(rawUrl, timedFetch).catch(() => null),
        );
        if (!preview) return json(404, { message: "No preview available." });
        return HttpServerResponse.fromWeb(
          Response.json(preview, { headers: { "cache-control": "public, max-age=300" } }),
        );
      });

    const BOARD_FEED_PATH = /^\/api\/boards\/([^/]+)\/feed\.xml$/;

    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = new URL(request.url, "http://localhost");
        const { pathname } = url;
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
        if (pathname === "/api/uploads" && request.method === "POST") {
          const webRequest = yield* HttpServerRequest.toWeb(request).pipe(Effect.orDie);
          return yield* uploadImage(webRequest);
        }
        if (pathname.startsWith(AVATAR_PREFIX) && request.method === "GET") {
          return yield* serveImage(avatars.raw, pathname.slice(AVATAR_PREFIX.length));
        }
        if (pathname.startsWith(UPLOAD_PREFIX) && request.method === "GET") {
          return yield* serveImage(uploads.raw, pathname.slice(UPLOAD_PREFIX.length));
        }
        if (pathname === "/api/feed.xml" && request.method === "GET") {
          return yield* serveRss();
        }
        const boardFeedMatch = BOARD_FEED_PATH.exec(pathname);
        if (boardFeedMatch && request.method === "GET") {
          return yield* serveRss(decodeURIComponent(boardFeedMatch[1]!));
        }
        if (pathname === "/api/unfurl" && request.method === "GET") {
          return yield* serveUnfurl(url.searchParams.get("url"));
        }
        const liveMatch = LIVE_PATH.exec(pathname);
        if (liveMatch && request.method === "GET") {
          return yield* live(request, decodeURIComponent(liveMatch[1]!));
        }
        return yield* api;
      }),
    };
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Cloudflare.D1.QueryDatabaseBinding,
        Cloudflare.R2.ReadWriteBucketBinding,
        Cloudflare.RateLimitBinding,
        Cloudflare.Workers.CronEventSourceLive,
      ),
    ),
  ),
) {}
