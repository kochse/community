# Community

Boards → threads → posts. Effect `HttpApi` on a Cloudflare Worker with D1, an Angular SPA on Workers static assets, all deployed by one Alchemy stack.

```
alchemy.run.ts            # Stack: Api Worker + D1 + R2 + Web (StaticSite)
apps/api/
  migrations/               # schema, applied on deploy
  src/auth.ts               # Better Auth config (Google sign-in), mounted at /api/auth/*
  src/domain.ts             # Effect Schema models + HttpApi definition
  src/api.ts                # HttpApi handlers; bindings come in as ApiDeps (tested in Node)
  src/repo.ts               # all queries + permission rules (runtime-independent, tested)
  src/messages.ts           # error messages in English and German (from Accept-Language)
  src/backups.ts            # weekly gzipped NDJSON backups to R2
  src/restore.ts            # backup -> SQL for `wrangler d1 execute` (scripts/restore.ts)
  src/webhooks.ts           # Discord/Slack webhooks: new-thread announcements, error alerts
  src/live.ts               # ThreadRoom Durable Object: live updates over WebSockets
  src/webpush.ts            # Web Push (RFC 8291 encryption + VAPID) with WebCrypto
  src/mail.ts               # weekly digest emails (Resend)
  src/turnstile.ts          # Turnstile token verification
  src/storage.ts            # R2 buckets for avatars and post images
  src/worker.ts             # Worker: Cloudflare bindings, auth, uploads, live sockets, crons
  scripts/vapid-keys.ts     # generates a VAPID key pair for web push
  test/                     # node:test: repo, HTTP integration (api.ts), push, mail, backups
apps/web/                 # Angular 22 (zoneless, signals, httpResource), English + German
  worker.ts                 # proxies /api/* to the Api worker; adds link-preview meta tags
  og.ts                     # Open Graph tags for /t/:id, /b/:slug, /u/:id
  public/sw.js              # service worker for push notifications (no caching)
  e2e/                      # Playwright tests (incl. axe) against the built SPA + the real API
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
- Follow threads (posting follows automatically); followers get notified about replies
- Admins rename, reorder and delete boards; moderators ban members (timed or permanent)
  and see a dashboard at `/admin`
- Mentions link to profiles (`/u/@handle`); quote replies; drafts are kept in the browser
- Search filters: board, author, solved threads
- English and German UI (language picker in the footer; defaults to the browser language)
- Shared links to threads, boards and profiles get titles and Open Graph previews
- Optional: browser push notifications, weekly email digests, Turnstile on a member's first post
- Account data export and deletion (content kept as "Deleted user", or removed)
- Unused uploaded images are deleted daily (cron)
- "Nachtschicht" design: dark by default, light theme, or follow the system (footer and header
  toggle); Inter + JetBrains Mono
- Unique `@handles` (changeable in the profile), tags on threads (board and search filters),
  polls, private 1:1 messages with blocking, edit history for authors and moderators, a
  moderation log at `/mod`
- Server error messages follow the UI language
- Weekly database backups to R2 (see Backups)
- Cross-board home feed (Active, Unsolved, Following), optional per-board thread templates,
  RSS 2.0 feeds (`/feed.xml`, `/b/:slug/feed.xml`)
- Syntax-highlighted code blocks with copy button, GitHub repo/issue/PR preview cards, post
  permalinks, jump-to-first-unread, `Ctrl/Cmd+K` command palette, `j`/`k`/`r` thread shortcuts
- Optional GitHub sign-in alongside Google

### Community care

- Private messages can be reported; moderators see only the reported message and may delete it
- Bookmarks (`/bookmarks`) and "Mark all read" per board
- Reputation (15 per accepted answer, 2 per reaction from someone else, 1 per post) and badges
  (First post, Helper, Expert, Popular, Regular, Veteran) on profiles; reputation next to authors
- New members confirm the house rules on `/welcome` (and pick a name and handle) before writing;
  everyone who joined earlier counts as onboarded
- Sign-in page (`/signin`) with Google, optional GitHub, and an optional email link (when Resend
  is configured)
- API reference: OpenAPI 3.1 at `/api/openapi.json`, rendered at `/api/docs`

## API

| Method | Path                                         |                                                      |
| ------ | -------------------------------------------- | ---------------------------------------------------- |
| GET    | `/api/boards`                                | list boards                                          |
| POST   | `/api/boards`                                | `{ slug, name, description, template? }` (admin)     |
| GET    | `/api/boards/:slug?cursor=&tag=`             | board + pinned + a page of threads                   |
| POST   | `/api/boards/:slug/threads`                  | `{ title, body, tags?, poll? }`                      |
| GET    | `/api/feed?filter=&tag=&cursor=`             | cross-board feed (`active`, `unsolved`, `following`) |
| GET    | `/api/tags`                                  | top tags with usage counts                           |
| GET    | `/feed.xml` · `/b/:slug/feed.xml`            | RSS 2.0 feeds (global and per board)                 |
| GET    | `/api/unfurl?url=`                           | GitHub repo/issue/PR preview metadata                |
| GET    | `/api/threads/:id?cursor=`                   | thread + a page of posts (marks it read)             |
| PATCH  | `/api/threads/:id`                           | `{ title?, tags? }` (author/mod)                     |
| DELETE | `/api/threads/:id`                           | (author/mod)                                         |
| PATCH  | `/api/threads/:id/moderation`                | `{ pinned?, locked? }` (mod)                         |
| PUT    | `/api/threads/:id/solution`                  | `{ postId \| null }` (author/mod)                    |
| GET    | `/api/threads/:id/live`                      | WebSocket of live events                             |
| POST   | `/api/threads/:id/posts`                     | `{ body }`                                           |
| GET    | `/api/posts/:id`                             | one post                                             |
| PATCH  | `/api/posts/:id`                             | `{ body }` (author/mod)                              |
| DELETE | `/api/posts/:id`                             | replies only (author/mod)                            |
| POST   | `/api/posts/:id/reactions`                   | `{ emoji }` toggles                                  |
| POST   | `/api/posts/:id/report`                      | `{ reason }`                                         |
| GET    | `/api/me`                                    | signed-in user, role, unread count                   |
| GET    | `/api/users?q=`                              | mention suggestions                                  |
| GET    | `/api/users/:id`                             | public profile                                       |
| PUT    | `/api/users/:id/role`                        | `{ role: member \| moderator }` (admin)              |
| GET    | `/api/notifications`                         | latest 50                                            |
| POST   | `/api/notifications/read`                    | `{ ids? }` (all if omitted)                          |
| GET    | `/api/reports`                               | open reports (mod)                                   |
| POST   | `/api/reports/:id/resolve`                   | (mod)                                                |
| GET    | `/api/search?q=&board=&author=&solved=&tag=` | full-text search with filters                        |
| POST   | `/api/uploads`                               | raw image body → `{ url }`                           |
| PATCH  | `/api/boards/:slug`                          | `{ name?, description?, template? }` (admin)         |
| DELETE | `/api/boards/:slug`                          | board with all threads (admin)                       |
| PUT    | `/api/boards`                                | `{ slugs }` sets the order (admin)                   |
| PUT    | `/api/threads/:id/subscription`              | `{ subscribed }` follow/unfollow                     |
| PUT    | `/api/users/:id/ban`                         | `{ reason, days \| null }` (mod)                     |
| DELETE | `/api/users/:id/ban`                         | lift a ban (mod)                                     |
| PATCH  | `/api/me/settings`                           | `{ emailDigest? }`                                   |
| GET    | `/api/me/export`                             | all your data as JSON                                |
| POST   | `/api/me/delete`                             | `{ deleteContent, confirm: "DELETE" }`               |
| POST   | `/api/push/subscriptions`                    | `{ endpoint, p256dh, auth }`                         |
| POST   | `/api/push/subscriptions/remove`             | `{ endpoint }`                                       |
| GET    | `/api/config`                                | which optional integrations are on                   |
| GET    | `/api/admin/stats`                           | dashboard numbers (mod)                              |
| GET    | `/api/admin/log`                             | moderation log (mod)                                 |
| PUT    | `/api/threads/:id/poll/vote`                 | `{ optionIds }` (empty takes it back)                |
| PATCH  | `/api/threads/:id/poll`                      | `{ closed }` (author/mod)                            |
| GET    | `/api/posts/:id/revisions`                   | earlier versions (author/mod)                        |
| PUT    | `/api/users/:id/block`                       | `{ blocked }`                                        |
| GET    | `/api/conversations`                         | your conversations                                   |
| POST   | `/api/conversations`                         | `{ userId, body }` starts or continues               |
| GET    | `/api/conversations/:id?cursor=`             | messages, newest page first                          |
| POST   | `/api/conversations/:id/messages`            | `{ body }`                                           |
| GET    | `/api/conversations/:id/live`                | WebSocket for new messages (members)                 |

## Auth

[Better Auth](https://better-auth.com) with Google sign-in (and optional GitHub sign-in), stored in D1. The SPA calls the API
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
   SITE_URL=             # optional, for links in emails (default https://community.cagx.de)
   ```

   Optional integrations — each stays off until its settings are present:

   | Feature               | Settings                                                                                                       |
   | --------------------- | -------------------------------------------------------------------------------------------------------------- |
   | GitHub sign-in        | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (callback `/api/auth/callback/github`)                              |
   | Push notifications    | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (generate with `node apps/api/scripts/vapid-keys.ts`) |
   | Weekly email digests  | `RESEND_API_KEY`, `MAIL_FROM` (a sender on a domain verified in Resend)                                        |
   | Turnstile             | `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` (widget must allow the site's host)                               |
   | Sign-in by email link | `RESEND_API_KEY`, `MAIL_FROM` (same as digests; turns on automatically)                                        |
   | Error alerts          | `ALERT_WEBHOOK_URL` (Discord or Slack incoming webhook)                                                        |
   | New-thread posts      | `ANNOUNCE_WEBHOOK_URL` (Discord or Slack incoming webhook)                                                     |
   | Rate-limit namespace  | `RATE_LIMIT_NAMESPACE` (default `1001`; previews use `9<PR number>`)                                           |

   Alchemy reads these at deploy/dev time and binds them to the Api worker as secrets.

## Backups

Every Sunday night (cron `23 2 * * SUN`; Cloudflare numbers weekdays 1–7 from Sunday, so names are used) the Api worker writes each table as gzipped NDJSON to
the `Backups` R2 bucket under `<date>/<table>.ndjson.gz`, plus `<date>/manifest.json`, and keeps
the newest 8. Sessions, verification codes and OAuth tokens are left out; the search index is not
backed up (it is rebuilt from posts, as in migration `0005`).

For recent mistakes, D1's own point-in-time restore is quicker:
`pnpm exec wrangler d1 time-travel restore <database> --timestamp <ISO time>` (last 30 days).
To restore from an R2 backup into a database with all migrations applied:

1. Download one day's files (`<date>/*.ndjson.gz`) from the `Backups` bucket into a folder, e.g.
   with `pnpm exec wrangler r2 object get <bucket>/<date>/<table>.ndjson.gz --file <folder>/<table>.ndjson.gz --remote`.
2. `node apps/api/scripts/restore.ts <folder> > restore.sql`
3. `pnpm exec wrangler d1 execute <database> --remote --file restore.sql`

Rows are upserted (parents first) and the search index is rebuilt. Sessions are not restored, so
everyone signs in again. The round trip is covered by `apps/api/test/ops.test.ts`.

## Monitoring

Workers Logs and Workers Issues are on (see `observability` in `apps/api/src/worker.ts`): errors
are grouped in the Cloudflare dashboard, which can notify you. With `ALERT_WEBHOOK_URL` (a Discord
or Slack incoming webhook) the Api worker also posts server errors (5xx), crashes and failed cron
jobs to that channel, at most once per kind of error every 5 minutes.

`ANNOUNCE_WEBHOOK_URL` (also Discord or Slack) gets a message for every new thread.

## Rate limiting

Writes are limited to 20 per minute per user. Each deploy stage should count separately:
production uses rate-limit namespace `1001`, and the preview workflow sets
`RATE_LIMIT_NAMESPACE` to `9<PR number>`. If the rate limiter itself is unavailable, writes are
allowed and a warning is logged: an outage of the limiter shouldn't take the forum down.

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
pnpm test       # API + link-preview tests (node:test + node:sqlite)
pnpm e2e        # build the SPA and run the Playwright tests (incl. axe, both themes)
```
