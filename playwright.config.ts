import { defineConfig } from "@playwright/test"

export default defineConfig({
  testDir: "test/e2e",
  snapshotPathTemplate: "{testDir}/screenshots/{arg}{ext}",
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:5180",
    viewport: { width: 1280, height: 840 },
    timezoneId: "Europe/Prague",
    channel: process.env.CHROME_PATH ? undefined : "chromium",
    trace: "retain-on-failure",
    launchOptions: { executablePath: process.env.CHROME_PATH, args: ["--no-sandbox"] }
  },
  webServer: { command: "node test/e2e/fixtures/start.mjs", url: "http://127.0.0.1:5180" }
})
