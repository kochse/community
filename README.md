# Community

Boards → threads → posts. Effect `HttpApi` on a Cloudflare Worker with D1, an Angular SPA on Workers static assets, all deployed by one Alchemy stack.

```
alchemy.run.ts            # Stack: Api Worker + D1 + Web (StaticSite)
apps/api/
  migrations/0001_init.sql  # schema + seed boards (applied on deploy)
  src/domain.ts             # Effect Schema models + HttpApi definition
  src/database.ts           # D1 database resource
  src/worker.ts             # Worker: handlers over D1
apps/web/                 # Angular 22 (zoneless, signals, httpResource)
  scripts/write-env.mjs     # bakes API_URL (from Alchemy) into the build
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
