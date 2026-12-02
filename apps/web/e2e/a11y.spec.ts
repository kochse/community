import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const login = (page: Page, as: string, to = "/") =>
  page.goto(`/api/test/login?as=${as}&to=${encodeURIComponent(to)}`);

test.beforeEach(async ({ request }) => {
  await request.post("/api/test/reset");
});

const pages: [string, string | null, string, string][] = [
  ["boards", null, "/", "h1"],
  ["board", "alice", "/b/general", ".list"],
  ["thread", "alice", "/b/help", ".post"],
  ["thread with poll", "alice", "/b/general", ".poll"],
  ["search", null, "/search?q=deploy", "mark"],
  ["profile", "alice", "/profile", "h1"],
  ["public profile", "alice", "/u/bob", "h1"],
  ["messages", "alice", "/messages", ".list"],
  ["notifications", "alice", "/notifications", "h1"],
  ["moderation", "admin", "/mod", ".log-table"],
  ["sign-in", null, "/signin", "h1"],
  ["welcome", "newbie", "/welcome", ".rules"],
  ["bookmarks", "alice", "/bookmarks", "h1"],
  ["dashboard", "admin", "/admin", ".chart"],
];

for (const theme of ["dark", "light"] as const) {
  for (const [name, as, path, ready] of pages) {
    test(`${name} has no serious accessibility problems (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript(() => localStorage.setItem("lang", "en"));
      if (as) await login(page, as, path);
      else await page.goto(path);
      if (name === "thread") await page.getByText("How do I deploy").click();
      if (name === "thread with poll") await page.getByText("Where should we meet?").click();
      await page.waitForSelector(ready);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const serious = results.violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
      expect(serious).toEqual([]);
    });
  }
}
