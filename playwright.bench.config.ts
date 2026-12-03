import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// The render speed benchmark (`npm run bench:render`, bench/render.bench.ts). Same app,
// fake Auth server and browser as the UI tests, plus a local stand-in for Hugging Face
// (bench/model-mirror.mjs) that serves the pinned, verified model files from models/:
// huggingface.co resolves to it inside this browser only. It renders with the real model,
// so it needs `npm run fetch:models` first and runs in the CI models job.
const MIRROR_PORT = Number(process.env.BENCH_MIRROR_PORT ?? 54443);
const project = base.projects![0];

export default defineConfig({
  ...base,
  testDir: "bench",
  testMatch: "**/*.bench.ts",
  timeout: 30 * 60_000,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  projects: [
    {
      ...project,
      use: {
        ...project.use,
        // The mirror's certificate is a throwaway self-signed one.
        ignoreHTTPSErrors: true,
        launchOptions: {
          ...project.use?.launchOptions,
          args: [
            ...(project.use?.launchOptions?.args ?? []),
            `--host-resolver-rules=MAP huggingface.co 127.0.0.1:${MIRROR_PORT}`,
            // Nothing leaves the machine.
            "--no-proxy-server",
          ],
        },
      },
    },
  ],
  webServer: [
    {
      command: "node bench/model-mirror.mjs",
      url: `https://127.0.0.1:${MIRROR_PORT}/__health`,
      ignoreHTTPSErrors: true,
      env: { BENCH_MIRROR_PORT: String(MIRROR_PORT) },
      reuseExistingServer: false,
      stdout: "pipe",
      timeout: 120_000,
    },
    ...(Array.isArray(base.webServer) ? base.webServer : base.webServer ? [base.webServer] : []),
  ],
});
