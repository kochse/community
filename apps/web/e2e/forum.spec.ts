import { expect, type Page, test } from "@playwright/test";

const login = (page: Page, as: string, to = "/") =>
  page.goto(`/api/test/login?as=${as}&to=${encodeURIComponent(to)}`);

test.beforeEach(async ({ page, request }) => {
  await request.post("/api/test/reset");
  await page.addInitScript(() => {
    if (!localStorage.getItem("lang")) localStorage.setItem("lang", "en");
  });
});

test("pinned and solved threads are marked, and pages have titles", async ({ page }) => {
  await page.goto("/b/general");
  await expect(page.locator("app-thread-row").first()).toContainText("Welcome & community rules");
  await expect(page.locator("app-thread-row").first()).toContainText("Pinned");
  await expect(page).toHaveTitle("General · Community");
  await page.goto("/b/help");
  await expect(page.getByText("✓ Solved")).toBeVisible();
});

test("the UI switches to German", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Language").selectOption("de");
  await expect(page.getByRole("heading", { name: "Boards" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Anmelden" })).toBeVisible();
  await expect(page.getByPlaceholder("Beiträge durchsuchen…")).toBeVisible();
});

test("replying: mention autocomplete, quoting, drafts, follow", async ({ page }) => {
  await login(page, "bob", "/b/help");
  await page.getByText("How do I deploy to Cloudflare?").click();
  await expect(page.locator(".post")).toHaveCount(2);

  // Quote the question into the reply.
  await page.locator(".post").first().getByRole("button", { name: "Quote" }).click();
  const reply = page.locator("#reply textarea");
  await expect(reply).toHaveValue(/^> \*\*Alice Smith wrote:\*\*\n> I ran `pnpm deploy`/);

  // Mention autocomplete inserts the handle.
  await reply.press("End");
  await reply.pressSequentially("Thanks @ali");
  await page.locator(".suggestions li").first().click();
  await expect(reply).toHaveValue(/@AliceSmith $/);

  // Drafts survive a reload.
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.locator("#reply textarea")).toHaveValue(/@AliceSmith/);
  await expect(page.getByText("Draft restored")).toBeVisible();

  await page.getByRole("button", { name: "Post reply" }).click();
  await expect(page.locator(".post")).toHaveCount(3);
  await expect(page.locator(".post").last().locator("blockquote")).toContainText("pnpm deploy");
  await expect(page.locator("#reply textarea")).toHaveValue("");

  // Bob is following (he posted); unfollow and follow again.
  await page.getByRole("button", { name: "Unfollow" }).click();
  await page.getByRole("button", { name: "Follow" }).click();
  await expect(page.getByRole("button", { name: "Unfollow" })).toBeVisible();

  // Alice was mentioned.
  await login(page, "alice", "/notifications");
  await expect(page.locator(".list li").first()).toContainText("Bob Builder mentioned you in");
});

test("mentions link to profiles inside the app", async ({ page }) => {
  await page.goto("/b/help");
  await page.getByText("How do I deploy to Cloudflare?").click();
  await page.getByRole("link", { name: "@AliceSmith" }).click();
  await expect(page).toHaveURL(/\/u\/@AliceSmith$/);
  await expect(page.getByRole("heading", { name: "Alice Smith" })).toBeVisible();
});

test("search filters by board, solved state and author", async ({ page }) => {
  await page.goto("/search?q=deploy");
  await expect(page.locator(".list li")).toHaveCount(6);
  await page.getByLabel("All boards").selectOption("help");
  await expect(page.locator(".list li")).toHaveCount(1);
  await page.getByLabel("Only solved threads").check();
  await expect(page.locator(".list li")).toHaveCount(1);
  await expect(page.locator("mark").first()).toHaveText(/deploy/i);

  await page.goto("/u/bob");
  await page.getByRole("link", { name: "Search their posts" }).click();
  await expect(page).toHaveURL(/author=bob/);
  await page.fill("input[type=search]", "deploy");
  await page.press("input[type=search]", "Enter");
  await expect(page.getByText("Posts by Bob Builder")).toBeVisible();
  await expect(page.locator(".list li")).toHaveCount(3);
});

test("moderators ban members, who then can't post", async ({ page }) => {
  await login(page, "admin", "/u/bob");
  await page.getByLabel("Reason").fill("Spamming");
  await page.getByLabel("Length").selectOption({ label: "7 days" });
  await page.getByRole("button", { name: "Ban", exact: true }).click();
  await expect(page.getByText(/Banned until .*: Spamming/)).toBeVisible();

  await login(page, "bob", "/b/general");
  await expect(page.locator(".banner")).toContainText("You are banned until");
  await page.getByLabel("Title").fill("Hello");
  await page.locator("app-composer textarea").fill("Am I allowed?");
  await page.getByRole("button", { name: "Post thread" }).click();
  await expect(page.locator(".error")).toContainText("You are banned");

  await login(page, "admin", "/u/bob");
  await page.getByRole("button", { name: "Lift ban" }).click();
  await expect(page.getByRole("button", { name: "Ban", exact: true })).toBeVisible();
});

test("admins reorder, rename and delete boards", async ({ page }) => {
  await login(page, "admin", "/");
  await page.getByRole("button", { name: "Manage boards" }).click();
  await page.getByRole("button", { name: "Move down" }).first().click();
  await expect(page.locator(".list li strong").first()).toHaveText("Help");

  await page
    .locator(".list li")
    .filter({ hasText: "Showcase" })
    .getByRole("button", { name: "Edit" })
    .click();
  await page.locator(".board-edit input[name=name]").fill("Show & Tell");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Show & Tell")).toBeVisible();

  page.once("dialog", (d) => d.accept());
  await page
    .locator(".list li")
    .filter({ hasText: "Show & Tell" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(page.getByText("Show & Tell")).toHaveCount(0);

  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".list li a.row")).toHaveCount(2);
});

test("the dashboard shows totals and 30 days of posts", async ({ page }) => {
  await login(page, "admin", "/admin");
  await expect(page.locator(".tile").first()).toContainText("4");
  await expect(page.locator(".chart-col")).toHaveCount(30);
  await page.locator(".chart-col").last().hover();
  await expect(page.locator(".chart-tip")).toBeVisible();
  await page.getByText("Show as table").click();
  await expect(page.locator(".chart-table tr")).toHaveCount(30);
});

test("settings: email digest, data export and account deletion", async ({ page }) => {
  await login(page, "alice", "/profile");
  const digest = page.getByLabel("Weekly email with unread notifications");
  await digest.check();
  await page.reload();
  await expect(page.getByLabel("Weekly email with unread notifications")).toBeChecked();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download my data" }).click();
  const file = await (await download).path();
  const data = JSON.parse((await import("node:fs")).readFileSync(file, "utf8"));
  expect(data.user.email).toBe("alice@example.com");
  expect(data.threads.length).toBeGreaterThan(0);

  await page.getByText("Delete account").click();
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByText("Your account was deleted.")).toBeVisible();

  await page.goto("/b/help");
  await page.getByText("How do I deploy to Cloudflare?").click();
  await expect(page.locator(".post").first()).toContainText("Deleted user");
});

test("the reaction picker closes on outside click, Escape and after choosing", async ({ page }) => {
  await login(page, "bob", "/b/showcase");
  await page.getByText("My side project").click();
  const post = page.locator(".post").first();
  const picker = post.locator("details.reaction-picker");
  const summary = picker.locator("summary");

  await summary.click();
  await expect(picker).toHaveAttribute("open", "");
  await page.locator("h1").click();
  await expect(picker).not.toHaveAttribute("open");

  await summary.click();
  await page.keyboard.press("Escape");
  await expect(picker).not.toHaveAttribute("open");

  await summary.click();
  await post.locator(".picker button").first().click();
  await expect(picker).not.toHaveAttribute("open");
  await expect(post.locator(".reactions > .reaction")).toHaveText(["👍 1"]);
});

test("code highlighting, copy button, GitHub preview card, tags and permalink", async ({
  page,
}) => {
  await login(page, "bob", "/b/general");
  await page.getByLabel("Title").fill("TypeScript + GitHub showcase");
  await page.getByLabel("Tags").fill("typescript, effect");
  await page
    .locator("app-composer textarea")
    .fill("```ts\nconst answer: number = 42;\n```\n\nhttps://github.com/kochse/community\n");
  await page.getByRole("button", { name: "Post thread" }).click();

  await expect(page.locator(".chips")).toContainText("#typescript");
  await expect(page.locator(".chips")).toContainText("#effect");
  await expect(page.locator(".code-block .code-lang")).toHaveText("ts");
  await expect(page.locator(".code-block code.hljs .hljs-keyword")).toHaveText("const");
  await page.locator(".code-block .code-copy").click();
  await expect(page.locator(".code-block .code-copy")).toHaveText("Copied!");

  await expect(page.locator(".gh-card")).toContainText("kochse/community");
  await expect(page.locator(".gh-card")).toContainText("TypeScript");

  await page.locator(".post .permalink").first().click();
  await expect(page.locator(".post .permalink").first()).toHaveText("Copied!");
  await expect(page).toHaveURL(/#p-/);
});

test("home feed tabs, tag filter, RSS feed, command palette and theme switcher", async ({
  page,
  request,
}) => {
  // The GitHub option is offered on the sign-in page when enabled in /api/config.
  await page.goto("/signin");
  await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();
  await page.goto("/");

  // Switch to Active and Unsolved feed tabs.
  await page.getByRole("tab", { name: "Active" }).click();
  await expect(page.locator("app-thread-row").first()).toBeVisible();
  await page.getByRole("tab", { name: "Unsolved" }).click();
  await expect(page.locator(".list")).not.toContainText("How do I deploy to Cloudflare?");

  // Filter by tag.
  await page.locator(".tag-bar button", { hasText: "#cloudflare" }).click();
  await expect(page.locator(".chip")).toContainText("Tag: #cloudflare");

  // RSS feed returns valid XML.
  const rss = await request.get("/feed.xml");
  expect(rss.status()).toBe(200);
  expect(rss.headers()["content-type"]).toContain("application/rss+xml");
  expect(await rss.text()).toContain('<rss version="2.0"');

  // Command palette opens with Ctrl+K and jumps to a board.
  await page.keyboard.press("Control+k");
  await expect(page.locator(".palette")).toBeVisible();
  const paletteInput = page.locator(".palette-input");
  await paletteInput.fill("help");
  // Pick the board entry itself (the list re-renders while filtering, so arrow keys can race).
  await page.locator(".palette-list li", { hasText: "/b/help" }).click();
  await expect(page).toHaveURL(/\/b\/help$/);

  // Manual theme switcher updates data-theme on <html>.
  await page.getByLabel("Theme").selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("admins can set a board thread template that pre-fills new threads", async ({ page }) => {
  await login(page, "admin", "/");
  await page.getByRole("button", { name: "Manage boards" }).click();
  await page
    .locator(".list li")
    .filter({ hasText: "Help" })
    .getByRole("button", { name: "Edit" })
    .click();
  await page
    .locator(".board-edit")
    .getByLabel("Thread template (optional)")
    .fill("## Problem\n\n## Steps");
  await page.getByRole("button", { name: "Save" }).click();

  await page.goto("/b/help");
  await expect(page.locator("app-composer textarea")).toHaveValue("## Problem\n\n## Steps");
});

test("live presence and typing indicators work in threads and direct messages", async ({
  page,
}) => {
  const sentMessages: string[] = [];
  await page.routeWebSocket(/\/api\/threads\/[^/]+\/live$/, (ws) => {
    ws.onMessage((msg) => {
      if (typeof msg === "string") sentMessages.push(msg);
    });
    // Send presence snapshot with 2 viewers and Alice typing.
    ws.send(
      JSON.stringify({
        type: "presence",
        viewers: 2,
        members: [
          { id: "alice", name: "Alice Smith", image: null },
          { id: "bob", name: "Bob Builder", image: null },
        ],
        typing: [{ id: "alice", name: "Alice Smith" }],
      }),
    );
  });

  await login(page, "bob", "/b/help");
  await page.getByText("How do I deploy to Cloudflare?").click();
  await expect(page.locator(".chip.presence")).toHaveText("2 reading");
  await expect(page.locator(".typing-indicator")).toContainText("Alice Smith is typing…");

  // Typing in the reply composer sends a typing event over the WebSocket.
  await page.locator("#reply textarea").fill("Working on a reply");
  await expect
    .poll(() => sentMessages.some((m) => m === JSON.stringify({ type: "typing", typing: true })))
    .toBe(true);

  // Direct messages show Online badge and typing indicator for the other member.
  await page.routeWebSocket(/\/api\/conversations\/[^/]+\/live$/, (ws) => {
    ws.send(
      JSON.stringify({
        type: "presence",
        viewers: 2,
        members: [
          { id: "alice", name: "Alice Smith", image: null },
          { id: "bob", name: "Bob Builder", image: null },
        ],
        typing: [{ id: "alice", name: "Alice Smith" }],
      }),
    );
  });

  await page.goto("/messages");
  await page.locator(".list a").first().click();
  await expect(page.locator(".profile-title .chip.live.on")).toContainText("Online");
  await expect(page.locator(".typing-indicator")).toContainText("Alice Smith is typing…");
});

test("moderators can move a thread to another board and merge duplicate threads", async ({
  page,
}) => {
  await login(page, "admin", "/b/general");
  await page.getByText("Topic 1").click();

  // Move "Topic 1" from General to Help.
  await page.getByRole("button", { name: "Move", exact: true }).click();
  await page.getByLabel("Move to board").selectOption("help");
  await page.locator("form.card").getByRole("button", { name: "Move" }).click();
  await expect(page.locator(".crumbs")).toContainText(/help/i);

  // Merge "Topic 1" into "How do I deploy to Cloudflare?".
  await page.getByRole("button", { name: "Merge", exact: true }).click();
  await page
    .getByLabel("Merge into thread")
    .selectOption({ label: "How do I deploy to Cloudflare? (Help)" });
  page.once("dialog", (d) => d.accept());
  await page.locator("form.card").getByRole("button", { name: "Merge" }).click();

  await expect(page.locator("h1")).toContainText("How do I deploy to Cloudflare?");
  await expect(page.locator(".post")).toHaveCount(3);
  await expect(page.locator(".posts")).toContainText("Deploy notes number 1.");

  // Both actions appear in the moderation log.
  await page.goto("/mod");
  await expect(page.locator(".log-table")).toContainText("moved a thread");
  await expect(page.locator(".log-table")).toContainText("merged threads");
});
