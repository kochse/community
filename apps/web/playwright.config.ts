import { defineConfig, devices } from "@playwright/test";

// End-to-end tests against the built SPA and e2e/server.ts (run `ng build` first).
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env["CI"] ? 1 : 0,
  reporter: process.env["CI"] ? "github" : "list",
  use: {
    baseURL: "http://localhost:4321",
    trace: "off",
    locale: "en-US",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "node --no-warnings e2e/server.ts",
    url: "http://localhost:4321/api/boards",
    reuseExistingServer: !process.env["CI"],
  },
});
