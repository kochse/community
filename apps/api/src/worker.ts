import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Redacted from "effect/Redacted";
import {
  apiDocsHtml,
  type ApiDeps,
  apiPlatform,
  makeApiLayer,
  openApiSpec,
  type PushMessage,
  type RepoHooks,
} from "./api.ts";
import { type Auth, makeAuth } from "./auth.ts";
import { backupDatabase } from "./backups.ts";
import { Database } from "./database.ts";
import { ClientConfig } from "./domain.ts";
import { renderRss } from "./feed.ts";
import { ThreadRoom } from "./live.ts";
import { renderDigest, sendMail, signInMail } from "./mail.ts";
import { type Lang, langFrom, messages } from "./messages.ts";
import { type Actor, type D1Like, makeRepo } from "./repo.ts";
import { Avatars, Backups, Uploads } from "./storage.ts";
import { verifyTurnstile } from "./turnstile.ts";
import { unfurlGitHub } from "./unfurl.ts";
import { announcement, makeAlerter, postToWebhook } from "./webhooks.ts";
import { sendPush, type VapidKeys } from "./webpush.ts";

const json = (status: number, body: unknown) =>
  HttpServerResponse.fromWeb(Response.json(body, { status }));

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const AVATAR_PREFIX = "/api/avatars/";
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const UPLOAD_PREFIX = "/api/uploads/";
const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
const THREAD_LIVE = /^\/api\/threads\/([^/]+)\/live$/;
const CONVERSATION_LIVE = /^\/api\/conversations\/([^/]+)\/live$/;
/** An optional setting: empty when not configured. */
const optional = (name: string) => Config.String(name).pipe(Config.withDefault(""));
/** fetch with a 5 s timeout, for best-effort calls. */
const timedFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, signal: AbortSignal.timeout(5000) });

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
    const m = messages(langFrom(webRequest.headers.get("accept-language")));
    const contentType = (webRequest.headers.get("content-type") ?? "").split(";")[0]!.trim();
    if (!IMAGE_TYPES.has(contentType)) return rejectImage(json(415, { message: m("imageType") }));
    const tooBig = json(413, { message: m("imageTooBig", { mb: maxBytes / 1024 / 1024 }) });
    if (Number(webRequest.headers.get("content-length") ?? 0) > maxBytes) {
      return rejectImage(tooBig);
    }
    const body = yield* Effect.promise(() => webRequest.arrayBuffer());
    if (body.byteLength === 0) return rejectImage(json(400, { message: m("emptyUpload") }));
    if (body.byteLength > maxBytes) return rejectImage(tooBig);
    const accepted: ImageUpload = { ok: true, body, contentType };
    return accepted;
  });

export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  {
    main: import.meta.url,
    // Workers Logs plus Workers Issues, which groups errors and can notify you in the dashboard.
    observability: {
      enabled: true,
      logs: { enabled: true, invocationLogs: true },
      issues: { enabled: true },
    },
  },
  Effect.gen(function* () {
    const db = yield* Cloudflare.D1.QueryDatabase(Database);
    const avatars = yield* Cloudflare.R2.ReadWriteBucket(Avatars);
    const uploads = yield* Cloudflare.R2.ReadWriteBucket(Uploads);
    const backups = yield* Cloudflare.R2.ReadWriteBucket(Backups);
    const rooms = yield* ThreadRoom;
    // Writes (threads, posts, reactions, reports, messages, uploads) per user.
    const writeLimit = yield* Cloudflare.RateLimit("WRITE_LIMIT", {
      // Each deploy stage needs its own namespace (a positive integer), or previews and production
      // share one counter. Production keeps 1001; the preview workflow sets 9<PR number>.
      namespaceId: yield* Config.String("RATE_LIMIT_NAMESPACE").pipe(Config.withDefault("1001")),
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
    /** Discord/Slack webhooks: errors, and announcements of new threads. */
    const alert = makeAlerter((yield* optional("ALERT_WEBHOOK_URL")) || null);
    const announceUrl = yield* optional("ANNOUNCE_WEBHOOK_URL");
    /** Runs a cron job; failures are logged and alerted instead of vanishing. */
    const guarded = <R>(name: string, job: Effect.Effect<void, unknown, R>) =>
      job.pipe(
        Effect.catchCause((cause) =>
          Effect.promise(() => alert(`cron ${name} failed`, Cause.pretty(cause))).pipe(
            Effect.asVoid,
          ),
        ),
      );

    const passkeyRpId = (yield* optional("PASSKEY_RP_ID")) || new URL(siteUrl).hostname;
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
            rpID: passkeyRpId,
            sendMagicLink: mail
              ? async (email, url) => {
                  const sent = await sendMail(mail, signInMail(email, url));
                  if (!sent) throw new Error("Could not send the sign-in email.");
                }
              : undefined,
          })),
      ),
    );

    /** A data layer for one request. */
    const repoFor = (lang: Lang, hooks?: RepoHooks) =>
      db.raw.pipe(
        Effect.map((raw) =>
          makeRepo(raw as unknown as D1Like, { adminEmails: admins, lang, ...hooks }),
        ),
      );

    /** The signed-in user, if any. */
    const viewerOf = (headers: Headers) =>
      Effect.gen(function* () {
        const betterAuth = yield* getAuth;
        const session = yield* Effect.promise(() => betterAuth.api.getSession({ headers }));
        return session ? (session.user satisfies Actor as Actor) : null;
      });

    /**
     * Counts a write against the user's budget. If the limiter itself fails, writes are allowed
     * (an outage shouldn't stop the forum) and the failure is logged.
     */
    const allowWrite = (user: Actor) =>
      writeLimit.limit({ key: user.id }).pipe(
        Effect.map(({ success }) => success),
        Effect.catch((error) =>
          Effect.sync(() => {
            console.warn("rate limiter unavailable, allowing write", error);
            return true;
          }),
        ),
      );

    /** Sends web pushes. Best effort, bounded by a timeout; expired subscriptions are removed. */
    const deliverPush = (pushes: readonly PushMessage[]) =>
      Effect.gen(function* () {
        if (!vapid || pushes.length === 0) return;
        const repo = yield* repoFor("en");
        const subs = yield* repo.pushSubscriptionsFor([...new Set(pushes.map((p) => p.userId))]);
        const gone = yield* Effect.promise(() =>
          Promise.all(
            subs.flatMap((sub) =>
              pushes
                .filter((p) => p.userId === sub.user_id)
                .map(async ({ title, body, url, tag }) => {
                  const result = await sendPush(
                    sub,
                    { title, body, url, tag },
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

    const deps: ApiDeps<Effect.Services<ReturnType<typeof repoFor>>> = {
      repo: repoFor,
      viewer: viewerOf,
      allowWrite,
      verifyHuman:
        turnstileSecret && turnstileSiteKey
          ? (token, ip) => Effect.promise(() => verifyTurnstile(turnstileSecret, token, ip))
          : null,
      broadcast: (room, event) => rooms.getByName(room).broadcast(event).pipe(Effect.ignore),
      deliverPush,
      announce: announceUrl
        ? (thread) =>
            Effect.promise(() =>
              postToWebhook(
                announceUrl,
                announcement({ ...thread, url: `${siteUrl}/t/${thread.id}` }),
              ),
            ).pipe(Effect.asVoid)
        : undefined,
      deleteUserFiles: (userId, includeUploads) =>
        Effect.gen(function* () {
          yield* deletePrefix(avatars.raw, `${userId}/`);
          if (includeUploads) yield* deletePrefix(uploads.raw, `${userId}/`);
        }),
      config: new ClientConfig({
        turnstileSiteKey: turnstileSecret && turnstileSiteKey ? turnstileSiteKey : null,
        vapidPublicKey: vapid?.publicKey ?? null,
        emailEnabled: mail !== null,
        githubAuth: Boolean(githubClientId && githubClientSecret),
        magicLinkAuth: mail !== null,
      }),
    };

    const api = yield* HttpRouter.toHttpEffect(
      makeApiLayer(deps).pipe(
        Layer.provide(apiPlatform),
        Layer.provide(
          HttpRouter.cors({
            allowedOrigins: ["*"],
            allowedMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allowedHeaders: ["Content-Type", "Accept-Language"],
          }),
        ),
      ),
    );

    // Daily: delete uploaded images no post uses (after a day, so drafts can still use them),
    // and give every user a handle.
    yield* Cloudflare.Workers.cron("17 3 * * *", () =>
      guarded(
        "cleanup",
        Effect.gen(function* () {
          const repo = yield* repoFor("en");
          yield* repo.ensureHandles();
          const bucket = yield* uploads.raw;
          const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
          for (let round = 0; round < 10; round++) {
            const keys = yield* repo.orphanedUploads(dayAgo);
            if (keys.length === 0) break;
            yield* Effect.promise(() => bucket.delete(keys));
            yield* repo.forgetUploads(keys);
          }
        }),
      ),
    );

    // Weekly (Monday morning): email digests of unread notifications, for users who opted in.
    yield* Cloudflare.Workers.cron("41 6 * * MON", () =>
      guarded(
        "digest",
        Effect.gen(function* () {
          if (!mail) return;
          const repo = yield* repoFor("en");
          for (const { user, items } of yield* repo.pendingDigests()) {
            const message = renderDigest(user.name, items, siteUrl);
            const sent = yield* Effect.promise(() =>
              sendMail(mail, { to: user.email, ...message }).catch(() => false),
            );
            if (sent) yield* repo.markDigestSent(user.id);
          }
        }),
      ),
    );

    // Weekly (Sunday night): database backup to R2.
    yield* Cloudflare.Workers.cron("23 2 * * SUN", () =>
      guarded(
        "backup",
        Effect.gen(function* () {
          const raw = yield* db.raw;
          const bucket = yield* backups.raw;
          yield* Effect.promise(() =>
            backupDatabase(raw as unknown as D1Like, {
              put: (key, body) => bucket.put(key, body),
              list: async (prefix) => {
                const keys: string[] = [];
                let cursor: string | undefined;
                do {
                  const page = await bucket.list({ prefix, cursor });
                  keys.push(...page.objects.map((o) => o.key));
                  cursor = page.truncated ? page.cursor : undefined;
                } while (cursor);
                return keys;
              },
              delete: (keys) => (keys.length ? bucket.delete(keys) : Promise.resolve()),
            }),
          );
        }),
      ),
    );

    /** `POST /api/profile/avatar` — raw image body; stores it and points the user's image at it. */
    const uploadAvatar = (webRequest: Request) =>
      Effect.gen(function* () {
        const m = messages(langFrom(webRequest.headers.get("accept-language")));
        const betterAuth = yield* getAuth;
        const session = yield* Effect.promise(() =>
          betterAuth.api.getSession({ headers: webRequest.headers }),
        );
        if (!session) return json(401, { message: m("signIn") });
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
        const lang = langFrom(webRequest.headers.get("accept-language"));
        const m = messages(lang);
        const user = yield* viewerOf(webRequest.headers);
        if (!user) return json(401, { message: m("signIn") });
        if (!(yield* allowWrite(user))) return json(429, { message: m("slowDown") });
        const repo = yield* repoFor(lang);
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

    /**
     * WebSockets for live updates: `/api/threads/:id/live` (anyone) and
     * `/api/conversations/:id/live` (members only), each served by its room.
     */
    const live = (
      request: HttpServerRequest.HttpServerRequest,
      kind: "thread" | "dm",
      id: string,
    ) =>
      Effect.gen(function* () {
        const lang = langFrom(request.headers["accept-language"]);
        const m = messages(lang);
        if (request.headers["upgrade"]?.toLowerCase() !== "websocket") {
          return json(426, { message: m("websocketExpected") });
        }
        const repo = yield* repoFor(lang);
        const user = yield* viewerOf(new Headers(request.headers));
        if (kind === "thread") {
          const exists = yield* repo.findThread(id).pipe(
            Effect.as(true),
            Effect.catchTag("NotFound", () => Effect.succeed(false)),
          );
          if (!exists) return json(404, { message: m("threadNotFound") });
        } else if (!user || !(yield* repo.isMember(user, id))) {
          return json(404, { message: m("conversationNotFound") });
        }
        // Strip any client-supplied presence headers before attaching the verified viewer.
        const headers = new Headers(request.headers);
        headers.delete("x-live-user-id");
        headers.delete("x-live-user-name");
        headers.delete("x-live-user-image");
        if (user) {
          headers.set("x-live-user-id", user.id);
          headers.set("x-live-user-name", encodeURIComponent(user.name));
          if (user.image) headers.set("x-live-user-image", user.image);
        }
        const webReq = yield* HttpServerRequest.toWeb(request).pipe(Effect.orDie);
        const forwarded = HttpServerRequest.fromWeb(new Request(webReq, { headers }));
        return yield* rooms.getByName(kind === "thread" ? id : `dm:${id}`).fetch(forwarded);
      });

    /** Serves an RSS 2.0 XML feed for the whole community or a single board. */
    const serveRss = (boardSlug?: string) =>
      Effect.gen(function* () {
        const repo = yield* repoFor("en");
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
        if (request.method === "GET") {
          if (pathname === "/api/feed.xml") return yield* serveRss();
          const boardFeed = BOARD_FEED_PATH.exec(pathname);
          if (boardFeed) return yield* serveRss(decodeURIComponent(boardFeed[1]!));
          if (pathname === "/api/unfurl") return yield* serveUnfurl(url.searchParams.get("url"));
          const thread = THREAD_LIVE.exec(pathname);
          if (thread) return yield* live(request, "thread", decodeURIComponent(thread[1]!));
          const dm = CONVERSATION_LIVE.exec(pathname);
          if (dm) return yield* live(request, "dm", decodeURIComponent(dm[1]!));
        }
        if (pathname === "/api/openapi.json" && request.method === "GET") {
          return HttpServerResponse.fromWeb(Response.json(openApiSpec()));
        }
        if (pathname === "/api/docs" && request.method === "GET") {
          return HttpServerResponse.fromWeb(
            new Response(apiDocsHtml, { headers: { "content-type": "text/html; charset=utf-8" } }),
          );
        }
        return yield* api.pipe(
          Effect.tap((response) =>
            response.status >= 500
              ? Effect.promise(() =>
                  alert(`API ${response.status}`, `${request.method} ${pathname}`),
                )
              : Effect.void,
          ),
          Effect.tapCause((cause) =>
            Effect.promise(() =>
              alert("API error", `${request.method} ${pathname}\n${Cause.pretty(cause)}`),
            ),
          ),
        );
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
