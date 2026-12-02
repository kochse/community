import assert from "node:assert/strict";
import { test } from "node:test";
import { injectMeta, metaFor, plainText } from "./og.ts";

const api = (routes: Record<string, unknown>) => async (path: string) =>
  path in routes ? Response.json(routes[path]) : new Response("{}", { status: 404 });

test("plainText strips markdown and truncates", () => {
  assert.equal(
    plainText("**Hi** [there](http://x) ![img](/a.png)\n```\ncode\n```\n> quote"),
    "Hi there quote",
  );
  assert.equal(plainText("x".repeat(300)).length, 200);
});

test("threads use the title and the opening post", async () => {
  const meta = await metaFor(
    new URL("https://c.example/t/abc"),
    api({
      "/api/threads/abc": {
        board: { name: "Help" },
        thread: { title: "How?", author: "Ada", authorImage: "/api/avatars/u/1" },
        posts: [{ body: "I *need* help" }],
      },
    }),
  );
  assert.deepEqual(meta, {
    title: "How?",
    description: "I need help",
    url: "https://c.example/t/abc",
    image: "https://c.example/api/avatars/u/1",
  });
});

test("unknown pages and other paths get no meta", async () => {
  assert.equal(await metaFor(new URL("https://c.example/t/missing"), api({})), null);
  assert.equal(await metaFor(new URL("https://c.example/search"), api({})), null);
});

test("injectMeta escapes values and sets the title", () => {
  const html = injectMeta("<html><head><title>Community</title></head><body></body></html>", {
    title: 'A "quoted" <title>',
    description: "d",
    url: "https://c.example/t/1",
  });
  assert.match(html, /<title>A &quot;quoted&quot; &lt;title&gt; · Community<\/title>/);
  assert.match(html, /<meta property="og:title" content="A &quot;quoted&quot; &lt;title&gt;" \/>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/c.example\/t\/1" \/>/);
  assert.doesNotMatch(html, /og:image/);
});
