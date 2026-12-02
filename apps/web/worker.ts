// Runs in front of the static assets (for `/api/*` and shareable pages, see `runWorkerFirst` in
// alchemy.run.ts). `/api/*` is forwarded to the Api worker over a service binding, so the API —
// and Better Auth's cookies — are same-origin with the SPA. Thread, board and profile pages get
// their title and Open Graph tags filled in, for link previews.
import { injectMeta, metaFor } from "./og.ts";

interface Env {
  API: { fetch(request: Request): Promise<Response> };
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const forwarded = (request: Request, url: URL) => {
  const headers = new Headers(request.headers);
  headers.set("x-forwarded-host", url.host);
  headers.set("x-forwarded-proto", url.protocol.slice(0, -1));
  return headers;
};

const BOARD_FEED = /^\/b\/([^/]+)\/feed\.xml$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return env.API.fetch(new Request(request, { headers: forwarded(request, url) }));
    }
    if (url.pathname === "/feed.xml") {
      return env.API.fetch(
        new Request(new URL("/api/feed.xml", url.origin), { headers: forwarded(request, url) }),
      );
    }
    const boardFeed = BOARD_FEED.exec(url.pathname);
    if (boardFeed) {
      return env.API.fetch(
        new Request(new URL(`/api/boards/${boardFeed[1]}/feed.xml`, url.origin), {
          headers: forwarded(request, url),
        }),
      );
    }
    const page = await env.ASSETS.fetch(request);
    if (request.method !== "GET" || !page.headers.get("content-type")?.includes("text/html")) {
      return page;
    }
    try {
      // Public data only: no cookies, so previews never depend on who's asking.
      const meta = await metaFor(url, (path) =>
        env.API.fetch(
          new Request(new URL(path, url.origin), {
            headers: {
              "x-forwarded-host": url.host,
              "x-forwarded-proto": url.protocol.slice(0, -1),
            },
          }),
        ),
      );
      if (!meta) return page;
      const headers = new Headers(page.headers);
      headers.delete("content-length");
      headers.delete("etag");
      headers.set("cache-control", "no-cache");
      return new Response(injectMeta(await page.text(), meta), { status: page.status, headers });
    } catch {
      return page;
    }
  },
};
