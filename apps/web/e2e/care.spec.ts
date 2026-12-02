import { expect, type Page, test } from "@playwright/test";

const login = (page: Page, as: string, to = "/") =>
  page.goto(`/api/test/login?as=${as}&to=${encodeURIComponent(to)}`);

test.beforeEach(async ({ page, request }) => {
  await request.post("/api/test/reset");
  await page.addInitScript(() => {
    if (!localStorage.getItem("lang")) localStorage.setItem("lang", "en");
  });
});

test("the sign-in page offers the configured providers", async ({ page }) => {
  await page.goto("/b/help");
  await page.getByRole("link", { name: "Sign in" }).first().click();
  await expect(page).toHaveURL(/\/signin$/);
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  // No email sending in this setup, so no magic-link form.
  await expect(page.getByLabel("Or get a sign-in link by email")).toHaveCount(0);
});

test("new members confirm the rules, then come back where they were", async ({ page }) => {
  await login(page, "newbie", "/b/help");
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole("heading", { name: "House rules" })).toBeVisible();
  await page.getByLabel("Name").fill("Nina Neu");
  await page.getByLabel("Handle").fill("nina");
  await expect(page.getByRole("button", { name: "Let's go" })).toBeDisabled();
  await page.getByLabel("I'll follow the house rules").check();
  await page.getByRole("button", { name: "Let's go" }).click();
  await expect(page).toHaveURL(/\/b\/help$/);
  await page.goto("/u/@nina");
  await expect(page.getByRole("heading", { name: "Nina Neu" })).toBeVisible();
});

test("bookmarks and marking a board read", async ({ page }) => {
  await login(page, "bob", "/b/help");
  await page.getByText("How do I deploy").click();
  await page.getByRole("button", { name: "Bookmark" }).click();
  await expect(page.getByRole("button", { name: "Remove bookmark" })).toBeVisible();
  await page.goto("/bookmarks");
  await expect(page.locator("app-thread-row")).toHaveCount(1);
  await expect(page.locator("app-thread-row")).toContainText("How do I deploy");

  await page.goto("/b/general");
  await expect(page.locator(".row.unread").first()).toBeVisible();
  await page.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.locator(".row.unread")).toHaveCount(0);
});

test("reputation and badges on profiles and posts", async ({ page }) => {
  await page.goto("/u/bob");
  await expect(page.locator(".rep-chip")).toContainText("reputation");
  await expect(page.getByText("1 accepted answer")).toBeVisible();
  await expect(page.locator(".badge-chip", { hasText: "Helper" })).toBeVisible();
  await page.goto("/b/help");
  await page.getByText("How do I deploy").click();
  await expect(page.locator(".post").nth(1).locator(".rep")).toBeVisible();
});

test("reported private messages reach moderators, who can delete them", async ({ page }) => {
  await login(page, "alice", "/messages");
  await page.getByText("Hi Alice").click();
  // The reason prompt, then the thank-you note.
  page.on(
    "dialog",
    (d) => void (d.type() === "prompt" ? d.accept("Unwanted contact") : d.accept()),
  );
  const thanked = page.waitForEvent("dialog", { predicate: (d) => d.type() === "alert" });
  await page.locator(".message").first().getByRole("button", { name: "Report" }).click();
  await thanked; // the report went through
  await expect(page.locator(".message")).toHaveCount(1);

  await login(page, "admin", "/mod");
  const report = page.locator(".report", { hasText: "private message" });
  await expect(report).toContainText("Hi Alice, thanks for the help!");
  await expect(report).toContainText("Unwanted contact");
  // (the dialog handler above accepts the confirmation)
  await report.getByRole("button", { name: "Delete message" }).click();
  await expect(page.locator(".report", { hasText: "private message" })).toHaveCount(0);
  await expect(page.locator(".log-table tbody tr").first()).toContainText(
    "deleted a private message",
  );

  await login(page, "alice", "/messages");
  await expect(page.locator(".list li").first()).not.toContainText("Hi Alice");
});

test("the API is described by OpenAPI", async ({ request }) => {
  const spec = await (await request.get("/api/openapi.json")).json();
  expect(spec.openapi).toBe("3.1.0");
  expect(Object.keys(spec.paths)).toContain("/api/bookmarks");
});

test("members can register, rename, sign in with, and remove a passkey", async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  await login(page, "alice", "/profile");
  await expect(page.getByRole("heading", { name: "Passkeys" })).toBeVisible();
  await expect(page.getByText("No passkeys registered yet.")).toBeVisible();

  // Register a passkey.
  await page.getByLabel("Passkey name (optional)").fill("MacBook Touch ID");
  await page.getByRole("button", { name: "Add passkey" }).click();
  await expect(page.locator(".passkey-list")).toContainText("MacBook Touch ID");

  // Rename the passkey.
  page.once("dialog", (d) => d.accept("Work MacBook"));
  await page.locator(".passkey-list").getByRole("button", { name: "Rename" }).click();
  await expect(page.locator(".passkey-list")).toContainText("Work MacBook");

  // Sign out, then sign back in with the registered passkey.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
  await page.goto("/signin");
  await page.getByRole("button", { name: "Sign in with Passkey" }).click();
  await expect(page).toHaveURL(/\/$/);

  // Verify the passkey session is active and remove the passkey.
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: "Alice Smith" })).toBeVisible();
  await expect(page.locator(".passkey-list")).toContainText("Work MacBook");
  page.once("dialog", (d) => d.accept());
  await page.locator(".passkey-list").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("No passkeys registered yet.")).toBeVisible();
});
