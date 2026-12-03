import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// The render speed benchmark (`npm run bench:render`, bench/render.bench.ts). Same app,
// fake Auth server and browser as the UI tests, but its own folder and a long timeout: it
// renders with the real pinned Kokoro model, so it needs `npm run fetch:models` first and
// runs in the CI models job, not with the UI tests.
export default defineConfig({
  ...base,
  testDir: "bench",
  testMatch: "**/*.bench.ts",
  timeout: 30 * 60_000,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
});
