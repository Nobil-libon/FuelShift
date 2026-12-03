import { defineConfig } from "@playwright/test";
import path from "node:path";

export default defineConfig({
  testDir: ".",
  outputDir: "../../test-results/stretch",
  testMatch: "stretch-features.spec.ts",
  use: {
    baseURL: "http://127.0.0.1:3101",
    browserName: "chromium",
    channel: "msedge",
    acceptDownloads: true,
  },
  webServer: {
    command: "node tests/stretch/stretch-dev-server.mjs",
    cwd: path.resolve(__dirname, "../.."),
    url: "http://127.0.0.1:3101/login",
    reuseExistingServer: false,
    timeout: 90_000,
  },
});
