import { expect, type Page, test } from "@playwright/test";

const login = (page: Page, as: string, to = "/") =>
  page.goto(`/api/test/login?as=${as}&to=${encodeURIComponent(to)}`);

test.beforeEach(async ({ page, request }) => {
  await request.post("/api/test/reset");
  await page.addInitScript(() => {
    if (!localStorage.getItem("lang")) localStorage.setItem("lang", "en");
  });
});

test("light and dark themes switch and persist", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await bg()).toBe("rgb(14, 17, 22)");
  await page.getByRole("button", { name: "Switch to light mode" }).click();
  expect(await bg()).toBe("rgb(246, 247, 249)");
  await page.reload();
  expect(await bg()).toBe("rgb(246, 247, 249)");
  await page.getByLabel("Theme").selectOption("system");
  expect(await bg()).toBe("rgb(14, 17, 22)");
});

test("tags filter a board; threads show their tags", async ({ page }) => {
  await page.goto("/b/general");
  await expect(page.locator("app-thread-row")).toHaveCount(7);
  await page.getByRole("link", { name: "#notes", exact: true }).click();
  await expect(page).toHaveURL(/tag=notes/);
  await expect(page.locator("app-thread-row")).toHaveCount(3);
  await expect(page.locator("app-thread-row").first()).toContainText("#notes");
});

test("a new thread with tags and a poll; voting shows results", async ({ page }) => {
  await login(page, "alice", "/b/general");
  await page.getByLabel("Title").fill("Team lunch");
  await page.locator("#new-thread app-composer textarea").fill("Let's decide.");
  await page.getByLabel("Tags").fill("food, Friday");
  await page.getByRole("button", { name: "+ Add a poll" }).click();
  await page.getByLabel("Question").fill("Pizza or sushi?");
  await page.getByPlaceholder("Option 1").fill("Pizza");
  await page.getByPlaceholder("Option 2").fill("Sushi");
  await page.getByRole("button", { name: "Post thread" }).click();

  await expect(page.getByRole("heading", { name: "Team lunch" })).toBeVisible();
  await expect(page.locator(".chips")).toContainText("#food");
  await expect(page.locator(".chips")).toContainText("#friday");
  await page.getByLabel("Sushi").check();
  await page.getByRole("button", { name: "Vote" }).click();
  await expect(page.locator(".poll-option").nth(1)).toContainText("100% · 1");
  await expect(page.getByText("1 vote")).toBeVisible();
  await page.getByRole("button", { name: "Close poll" }).click();
  await expect(page.getByText("closed")).toBeVisible();
  await expect(page.getByRole("button", { name: "Vote" })).toHaveCount(0);
});

test("private messages: read, reply, start a new conversation", async ({ page }) => {
  await login(page, "alice", "/");
  await expect(page.getByRole("link", { name: "Messages, 1 unread" })).toBeVisible();
  await page.getByRole("link", { name: "Messages, 1 unread" }).click();
  await page.getByText("Hi Alice, thanks for the help!").click();
  await expect(page.locator(".message")).toHaveCount(1);
  await page.locator("app-composer textarea").fill("You're welcome!");
  await page.locator("app-composer textarea").press("Control+Enter");
  await expect(page.locator(".message.mine")).toHaveText(/You're welcome!/);
  await expect(page.getByRole("link", { name: "Messages, 0 unread" })).toBeVisible();

  await page.goto("/u/admin");
  await page.locator("app-composer textarea").fill("Hello admin");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page).toHaveURL(/\/messages\/.+/);
  await expect(page.locator(".message.mine")).toHaveText(/Hello admin/);

  await login(page, "admin", "/messages");
  await expect(page.locator(".list li").first()).toContainText("Hello admin");
});

test("blocking stops messages", async ({ page }) => {
  await login(page, "alice", "/u/bob");
  await page.getByRole("button", { name: "Block" }).click();
  await expect(page.getByText("You blocked this person.")).toBeVisible();
  await login(page, "bob", "/messages");
  await page.getByText("Hi Alice").click();
  await page.locator("app-composer textarea").fill("Still there?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".error")).toHaveText("You can't message this person.");
});

test("handles are unique and changeable", async ({ page }) => {
  await login(page, "bob", "/profile");
  const handle = page.getByLabel("Handle");
  await expect(handle).toHaveValue("BobBuilder");
  await handle.fill("AliceSmith");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".error")).toHaveText("@AliceSmith is already taken.");
  await handle.fill("bob_the_builder");
  await page.getByRole("button", { name: "Save" }).click();
  await page.goto("/u/@bob_the_builder");
  await expect(page.getByRole("heading", { name: "Bob Builder" })).toBeVisible();
});

test("edit history and the moderation log", async ({ page }) => {
  await login(page, "admin", "/b/showcase");
  await page.getByText("My side project").click();
  const reply = page.locator(".post").nth(1);
  await reply.getByRole("button", { name: "edited" }).click();
  await expect(reply.locator(".revisions")).toContainText("Buy cheap stuff");
  await reply.getByRole("button", { name: "Delete" }).click({ trial: true });
  page.once("dialog", (d) => d.accept());
  await reply.getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(".post")).toHaveCount(1);

  await page.goto("/mod");
  await expect(page.locator(".log-table tbody tr").first()).toContainText("deleted a post");
  await expect(page.locator(".log-table tbody tr").first()).toContainText("Ada Admin");
});

test("server errors arrive in German when the UI is German", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("lang", "de"));
  await login(page, "bob", "/profile");
  await page.getByLabel("Handle").fill("AliceSmith");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.locator(".error")).toHaveText("@AliceSmith ist schon vergeben.");
});
