import { defineConfig, devices } from "@playwright/test";

const PORT = process.env.PLAYWRIGHT_PORT ?? "3100";
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    // First `next dev` may exit once for the agent upgrade nudge; the retry starts the server.
    command: `sh -c 'npx next dev --port ${PORT} --hostname 127.0.0.1 || npx next dev --port ${PORT} --hostname 127.0.0.1'`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      ...process.env,
      NEXT_PUBLIC_E2E_MOCKS: "true",
      CURSOR_AGENT: "",
      CURSOR_EXTENSION_HOST_ROLE: "",
      CURSOR_TRACE_ID: "",
      AI_AGENT: "",
      __NEXT_AGENT_UPGRADE: "",
    },
  },
});
