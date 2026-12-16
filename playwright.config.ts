import { defineConfig } from "@playwright/test";
import { url } from "./tests/browser-fixture";

export default defineConfig({
  testDir: "./tests",
  testMatch: "browser.spec.ts",
  use: { baseURL: url, trace: "retain-on-failure" },
  projects: [
    { name: "desktop Chromium", use: { browserName: "chromium", viewport: { width: 1280, height: 900 } } },
    { name: "phone Firefox", use: { browserName: "firefox", viewport: { width: 390, height: 844 } } },
  ],
  webServer: { command: "bun run build && bun tests/browser-server.ts", url: url + "/health", reuseExistingServer: false },
});
