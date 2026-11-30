# Community

Boards → threads → posts. Effect `HttpApi` on a Cloudflare Worker with D1, an Angular SPA on Workers static assets, all deployed by one Alchemy stack.

```
alchemy.run.ts            # Stack: Api Worker + D1 + Web (StaticSite)
apps/api/
  migrations/0001_init.sql  # schema + seed boards (applied on deploy)
  migrations/0002_auth.sql  # Better Auth tables (user, session, account, verification)
  src/auth.ts               # Better Auth config (Google sign-in), mounted at /api/auth/*
  src/domain.ts             # Effect Schema models + HttpApi definition
  src/database.ts           # D1 database resource
  src/worker.ts             # Worker: handlers over D1
apps/web/                 # Angular 22 (zoneless, signals, httpResource)
  worker.ts                 # proxies /api/* to the Api worker (same-origin API + auth cookies)
  scripts/write-env.mjs     # writes the ng serve /api proxy (from Alchemy's API_URL)
```

## API

| Method | Path                        |                               |
| ------ | --------------------------- | ----------------------------- |
| GET    | `/api/boards`               | list boards                   |
| POST   | `/api/boards`               | `{ slug, name, description }` |
| GET    | `/api/boards/:slug`         | board + threads               |
| POST   | `/api/boards/:slug/threads` | `{ title, author, body }`     |
| GET    | `/api/threads/:id`          | thread + posts                |
| POST   | `/api/threads/:id/posts`    | `{ author, body }`            |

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
```
