import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";
import Api from "./apps/api/src/worker.ts";

const webDir = new URL("./apps/web", import.meta.url).pathname;

export default Alchemy.Stack(
  "Community",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const api = yield* Api;

    const web = yield* Cloudflare.Website.StaticSite("Web", {
      cwd: webDir,
      command: "pnpm run build",
      outdir: "dist/web/browser",
      // Proxies /api/* to the Api worker so the API and auth cookies are same-origin.
      main: new URL("./apps/web/worker.ts", import.meta.url).pathname,
      env: { API: api, API_URL: api.url.as<string>() },
      // /api/* is proxied; thread, board and profile pages get link-preview meta tags.
      assets: {
        notFoundHandling: "single-page-application",
        runWorkerFirst: ["/api/*", "/feed.xml", "/t/*", "/b/*", "/u/*"],
      },
      // In `alchemy dev` the top-level env (with the local API URL) is passed to ng serve.
      dev: { command: "pnpm run start" },
    });

    return {
      apiUrl: api.url.as<string>(),
      webUrl: web.url.as<string>(),
    };
  }),
);
