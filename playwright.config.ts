import { defineConfig, devices } from "@playwright/test";

const E2E_PORT = process.env.E2E_PORT || "3000";
const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: "list",
  use: {
    baseURL: E2E_BASE_URL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `"${process.execPath}" node_modules/next/dist/bin/next start --port ${E2E_PORT} --hostname 127.0.0.1`,
    url: `${E2E_BASE_URL}/api/health`,
    reuseExistingServer: process.env.ARCHVERSE_E2E_MANAGED_SERVER === "1" || !process.env.CI,
    timeout: 60_000,
    env: {
      ...(Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string"
        )
      ) as Record<string, string>),
      DATABASE_PROVIDER: process.env.E2E_DATABASE_PROVIDER || "sqlite",
      ARCHVERSE_DB_PATH:
        process.env.E2E_ARCHVERSE_DB_PATH || "./data/archverse-e2e.db",
      ARCHVERSE_FACTORY_EXECUTION_MODE:
        process.env.E2E_FACTORY_EXECUTION_MODE || "in-process",
      ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS:
        process.env.ARCHVERSE_STUDIO_BOOTSTRAP_EMAILS ||
        "studio-reviewer@archverse.local",
    },
  },
});
