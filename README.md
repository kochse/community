# Community

Boards → threads → posts. Effect `HttpApi` on a Cloudflare Worker with D1, an Angular SPA on Workers static assets, all deployed by one Alchemy stack.

```
alchemy.run.ts            # Stack: Api Worker + D1 + R2 + Web (StaticSite)
apps/api/
  migrations/               # schema (applied on deploy); 0005 adds moderation, reactions,
                            # read state, notifications, reports and the FTS5 search index
  src/auth.ts               # Better Auth config (Google sign-in), mounted at /api/auth/*
  src/domain.ts             # Effect Schema models + HttpApi definition
  src/repo.ts               # all queries + permission rules (runtime-independent, tested)
  src/live.ts               # ThreadRoom Durable Object: live updates over WebSockets
  src/storage.ts            # R2 buckets for avatars and post images
  src/worker.ts             # Worker: auth, rate limiting, uploads, live, HttpApi handlers
  test/                     # node:test suite against node:sqlite with the real migrations
apps/web/                 # Angular 22 (zoneless, signals, httpResource)
  worker.ts                 # proxies /api/* to the Api worker (same-origin API + auth cookies)
  scripts/write-env.mjs     # writes the ng serve /api proxy (from Alchemy's API_URL)
```

## Features

- Boards → threads → posts, with cursor pagination (30 threads / 50 posts per page)
- Markdown posts (GFM; raw HTML is shown as text), image uploads (button or paste) to R2
- Edit/delete your own threads and posts; reactions; "solved" answers marked by the thread author
- Unread markers per thread, `@mention` autocomplete, notifications for mentions and replies
- Public profiles at `/u/:id`; full-text search (D1 FTS5)
- Live updates: a Durable Object per thread pushes changes to open tabs over WebSockets
- Roles: **admins** (from `ADMIN_EMAILS`) create boards and appoint **moderators**, who can pin,
  lock, edit and delete anything and handle reported posts at `/mod`
- Writes are rate limited per user (20/min) with a Workers rate-limit binding

## API

| Method | Path                          |                                          |
| ------ | ----------------------------- | ---------------------------------------- |
| GET    | `/api/boards`                 | list boards                              |
| POST   | `/api/boards`                 | `{ slug, name, description }` (admin)    |
| GET    | `/api/boards/:slug?cursor=`   | board + pinned + a page of threads       |
| POST   | `/api/boards/:slug/threads`   | `{ title, body }`                        |
| GET    | `/api/threads/:id?cursor=`    | thread + a page of posts (marks it read) |
| PATCH  | `/api/threads/:id`            | `{ title }` (author/mod)                 |
| DELETE | `/api/threads/:id`            | (author/mod)                             |
| PATCH  | `/api/threads/:id/moderation` | `{ pinned?, locked? }` (mod)             |
| PUT    | `/api/threads/:id/solution`   | `{ postId \| null }` (author/mod)        |
| GET    | `/api/threads/:id/live`       | WebSocket of live events                 |
| POST   | `/api/threads/:id/posts`      | `{ body }`                               |
| GET    | `/api/posts/:id`              | one post                                 |
| PATCH  | `/api/posts/:id`              | `{ body }` (author/mod)                  |
| DELETE | `/api/posts/:id`              | replies only (author/mod)                |
| POST   | `/api/posts/:id/reactions`    | `{ emoji }` toggles                      |
| POST   | `/api/posts/:id/report`       | `{ reason }`                             |
| GET    | `/api/me`                     | signed-in user, role, unread count       |
| GET    | `/api/users?q=`               | mention suggestions                      |
| GET    | `/api/users/:id`              | public profile                           |
| PUT    | `/api/users/:id/role`         | `{ role: member \| moderator }` (admin)  |
| GET    | `/api/notifications`          | latest 50                                |
| POST   | `/api/notifications/read`     | `{ ids? }` (all if omitted)              |
| GET    | `/api/reports`                | open reports (mod)                       |
| POST   | `/api/reports/:id/resolve`    | (mod)                                    |
| GET    | `/api/search?q=`              | full-text search                         |
| POST   | `/api/uploads`                | raw image body → `{ url }`               |

## Auth

[Better Auth](https://better-auth.com) with Google sign-in, stored in D1. The SPA calls the API
on its own origin (`/api/*` is proxied by the Web worker in production and by ng serve in dev), so
session cookies are first-party.

1. In Google Cloud Console → APIs & Services → Credentials, create an OAuth client ID (Web
   application) with these authorized redirect URIs:
   - `http://localhost:4200/api/auth/callback/google` (dev)
   - `https://<your web url>/api/auth/callback/google` (production — the `webUrl` output)
2. Create `.env` in the repo root:

   ```sh
   BETTER_AUTH_SECRET=   # openssl rand -base64 32
   GOOGLE_CLIENT_ID=
   GOOGLE_CLIENT_SECRET=
   ADMIN_EMAILS=         # optional, comma-separated: who can create boards and appoint mods
   ```

   Alchemy reads these at deploy/dev time and binds them to the Api worker as secrets.

## Commands

```sh
pnpm install
pnpm exec alchemy profile edit --add Cloudflare   # one-time login
pnpm dev        # local Worker + D1 sim + ng serve
pnpm deploy     # deploy to Cloudflare
pnpm destroy    # tear it all down
pnpm lint       # oxlint
pnpm fmt        # oxfmt
pnpm typecheck
pnpm test       # API tests (node:test + node:sqlite)
```
