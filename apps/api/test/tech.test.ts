import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as Effect from "effect/Effect";
import { renderRss } from "../src/feed.ts";
import { makeRepo } from "../src/repo.ts";
import { parseGitHubUrl, unfurlGitHub } from "../src/unfurl.ts";
import { makeTestDb } from "./sqlite-d1.ts";

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
const failure = async <A, E>(effect: Effect.Effect<A, E>) =>
  String(Reflect.get(Object(await Effect.runPromise(Effect.flip(effect))), "_tag"));

describe("board templates, tags, feed and rss", () => {
  test("boards store templates and threads support tags, feed filters and rss", async () => {
    const db = makeTestDb();
    let tick = 0;
    const repo = makeRepo(db.d1, {
      adminEmails: new Set(["admin@example.com"]),
      now: () => new Date(Date.UTC(2026, 5, 1) + tick++ * 1000).toISOString(),
    });
    const admin = db.addUser("admin", "Ada Admin", "admin@example.com");
    const alice = db.addUser("alice", "Alice");
    const bob = db.addUser("bob", "Bob");

    const qa = await run(
      repo.createBoard(admin, {
        slug: "qa",
        name: "Q&A",
        description: "Questions",
        template: "## Problem\n\n## Expected\n",
      }),
    );
    assert.equal(qa.template, "## Problem\n\n## Expected\n");

    const updatedQa = await run(
      repo.updateBoard(admin, "qa", { template: "## Issue\n\n## Code\n" }),
    );
    assert.equal(updatedQa.template, "## Issue\n\n## Code\n");

    await run(repo.createBoard(admin, { slug: "demos", name: "Demos", description: "Demos" }));

    const t1 = await run(
      repo.createThread(alice, "qa", {
        title: "TypeScript generics question",
        body: "How do I infer return types?",
        tags: ["TypeScript", "generics", "typescript"],
      }),
    );
    assert.deepEqual(t1.tags, ["generics", "typescript"]);

    const reply = await run(repo.createPost(bob, t1.id, "Use ReturnType<T>."));
    await run(repo.solveThread(alice, t1.id, reply.id));

    const t2 = await run(
      repo.createThread(bob, "demos", {
        title: "Cloudflare Worker starter",
        body: "Built with Effect and TypeScript.",
        tags: ["cloudflare", "typescript"],
      }),
    );

    // Update tags on a thread.
    const t2Updated = await run(
      repo.updateThread(bob, t2.id, {
        title: t2.title,
        tags: ["cloudflare", "typescript", "effect"],
      }),
    );
    assert.deepEqual(t2Updated.tags, ["cloudflare", "effect", "typescript"]);

    // Board tag filter.
    const qaTs = await run(repo.getBoard("qa", null, undefined, "typescript"));
    assert.equal(qaTs.threads.length, 1);
    const qaCf = await run(repo.getBoard("qa", null, undefined, "cloudflare"));
    assert.equal(qaCf.threads.length, 0);

    // Search tag filter.
    const searchCf = await run(repo.search("typescript", { tag: "cloudflare" }));
    assert.equal(searchCf.length, 1);
    assert.equal(searchCf[0]!.threadId, t2.id);

    // Top tags.
    const tags = await run(repo.listTags());
    assert.equal(tags[0]!.tag, "typescript");
    assert.equal(tags[0]!.count, 2);

    // Cross-board feed: active, unsolved, following, tag.
    const active = await run(repo.listFeed(null, { filter: "active" }));
    assert.deepEqual(
      active.items.map((i) => i.thread.id),
      [t2.id, t1.id],
    );
    assert.equal(active.items[0]!.boardSlug, "demos");

    const unsolved = await run(repo.listFeed(null, { filter: "unsolved" }));
    assert.deepEqual(
      unsolved.items.map((i) => i.thread.id),
      [t2.id],
    );

    assert.equal(await failure(repo.listFeed(null, { filter: "following" })), "Unauthorized");
    const aliceFollowing = await run(repo.listFeed(alice, { filter: "following" }));
    assert.deepEqual(
      aliceFollowing.items.map((i) => i.thread.id),
      [t1.id],
    );

    const effectFeed = await run(repo.listFeed(null, { tag: "effect" }));
    assert.deepEqual(
      effectFeed.items.map((i) => i.thread.id),
      [t2.id],
    );

    // RSS items + XML rendering.
    const rss = await run(repo.rssItems());
    assert.equal(rss.items.length, 2);
    const xml = renderRss({
      title: "Community",
      description: "Latest <threads> & posts",
      siteUrl: "https://community.example",
      feedUrl: "https://community.example/feed.xml",
      linkUrl: "https://community.example",
      items: rss.items,
    });
    assert.match(xml, /<rss version="2\.0"/);
    assert.match(xml, /Latest &lt;threads&gt; &amp; posts/);
    assert.match(xml, /<category>typescript<\/category>/);
    assert.match(xml, /https:\/\/community\.example\/t\//);
  });
});

describe("github unfurl", () => {
  test("parseGitHubUrl accepts repos, issues and PRs, and rejects other hosts", () => {
    assert.deepEqual(parseGitHubUrl("https://github.com/kochse/community"), {
      kind: "repo",
      owner: "kochse",
      repo: "community",
      canonical: "https://github.com/kochse/community",
    });
    assert.deepEqual(parseGitHubUrl("https://github.com/kochse/community/issues/42"), {
      kind: "issue",
      owner: "kochse",
      repo: "community",
      number: 42,
      canonical: "https://github.com/kochse/community/issues/42",
    });
    assert.deepEqual(parseGitHubUrl("https://github.com/kochse/community/pull/7"), {
      kind: "pull",
      owner: "kochse",
      repo: "community",
      number: 7,
      canonical: "https://github.com/kochse/community/pull/7",
    });
    assert.equal(parseGitHubUrl("https://evil.example/kochse/community"), null);
    assert.equal(parseGitHubUrl("https://github.com/kochse/community/blob/main/README.md"), null);
  });

  test("unfurlGitHub maps GitHub API responses for repos and PRs", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/repos/kochse/community")) {
        return Response.json({
          full_name: "kochse/community",
          description: "Boards, threads, posts",
          language: "TypeScript",
          stargazers_count: 123,
          html_url: "https://github.com/kochse/community",
        });
      }
      if (url.endsWith("/repos/kochse/community/pulls/7")) {
        return Response.json({
          title: "Add syntax highlighting",
          body: "Highlights fenced code blocks",
          state: "closed",
          merged: true,
          html_url: "https://github.com/kochse/community/pull/7",
        });
      }
      return new Response("Not found", { status: 404 });
    };

    const repoPreview = await unfurlGitHub("https://github.com/kochse/community", fakeFetch);
    assert.equal(repoPreview?.kind, "repo");
    assert.equal(repoPreview?.language, "TypeScript");
    assert.equal(repoPreview?.stars, 123);

    const prPreview = await unfurlGitHub("https://github.com/kochse/community/pull/7", fakeFetch);
    assert.equal(prPreview?.kind, "pull");
    assert.equal(prPreview?.state, "merged");
    assert.equal(prPreview?.number, 7);
  });
});
