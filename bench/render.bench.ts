// Render speed benchmark (`npm run bench:render`; PROGRESS.md run 30). Renders /spike/voice's
// fixed sample briefing (about 57 seconds of audio, the text of Thalia's iPhone tests) with
// the real pinned 8-bit Kokoro model, through the app's own worker, served ONNX Runtime and
// pinned loader, on "Standard, 4 threads" (8-bit WASM, the phone's fallback path), in
// headless Chromium. One warm-up pass, then BENCH_PASSES measured passes; the median
// real-time factor (render seconds per audio second) must stay within 20% of the recorded
// baseline in scripts/bench-render-baseline.json (lib/bench/render-bench.ts).
//
// The model files come from models/ (`npm run fetch:models`, SHA-256 verified) and the
// kokoro-js package's voices, served in place of Hugging Face. The worker checks every
// file's SHA-256 against its pin again, exactly as on the phone.
//
// CI has no GPU, so the graphics-chip (WebGPU) path is not measured here: its speed is an
// iPhone measurement, from render_log rows with render_path = 'webgpu'. A CI runner's CPU is
// not a phone's either: this number tracks regressions in the app's render path over time,
// it does not predict the phone's speed.

import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import modelPins from "../scripts/model-pins.json";
import { compareToBaseline, parseBaseline, parseDoneLine, summarize } from "../lib/bench/render-bench";
import { signIn } from "../e2e/sign-in";

// Playwright loads this file as CommonJS, so paths come from the repository root (the
// working directory of npm run bench:render), not import.meta.
const MODELS_DIR = join(process.cwd(), "models");
const VOICES_DIR = join(process.cwd(), "node_modules", "kokoro-js", "voices");
/** The files the WASM path loads; each must match its pin before the browser sees it. */
const WASM_FILES = ["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx"];
const BENCH_PASSES = Number(process.env.BENCH_PASSES ?? 3);
const BASELINE_FILE = "scripts/bench-render-baseline.json";
const RESULT_FILE = "bench-results/render.json";

test("render speed: 8-bit Kokoro on WASM with 4 threads, the fixed sample", async ({ page }) => {
  const kokoro = modelPins.kokoro;
  for (const path of WASM_FILES) {
    const pin = kokoro.files.find((f) => f.path === path);
    const bytes = await readFile(join(MODELS_DIR, kokoro.repo, path)).catch(() => null);
    expect(bytes, `${path} is missing: run npm run fetch:models first`).not.toBeNull();
    expect(createHash("sha256").update(bytes!).digest("hex"), `${path} SHA-256`).toBe(pin?.sha256);
  }

  const served: string[] = [];
  await page.context().route(/^https:\/\/([a-z0-9-]+\.)*(huggingface\.co|hf\.co)\//, async (route) => {
    const url = new URL(route.request().url());
    const match = /^\/([^/]+\/[^/]+)\/resolve\/([0-9a-f]{40})\/(.+)$/.exec(url.pathname);
    if (!match || match[1] !== kokoro.repo || match[2] !== kokoro.revision) return route.fulfill({ status: 404 });
    const path = decodeURIComponent(match[3]);
    if (path.includes("..")) return route.fulfill({ status: 404 });
    const file = path.startsWith("voices/") ? join(VOICES_DIR, path.slice("voices/".length)) : join(MODELS_DIR, kokoro.repo, path);
    const body = await readFile(file).catch(() => null);
    if (!body) return route.fulfill({ status: 404 });
    served.push(path);
    return route.fulfill({
      status: 200,
      body,
      headers: {
        "content-type": "application/octet-stream",
        "access-control-allow-origin": "*",
        "cross-origin-resource-policy": "cross-origin",
      },
    });
  });

  await signIn(page, "/spike/voice");
  await page.getByRole("radio", { name: "Standard, 4 threads" }).check();
  const log = page.locator("pre");
  const render = page.getByRole("button", { name: "Render the sample briefing" });

  for (let pass = 0; pass <= BENCH_PASSES; pass++) {
    await render.click();
    await expect.poll(async () => parseDoneLine(await log.innerText(), "all").length, { timeout: 15 * 60_000, intervals: [2000] }).toBe(pass + 1);
    await expect(render).toBeVisible();
  }
  const text = await log.innerText();
  expect(text).not.toContain("FAILED");
  expect(text).toContain("threads = 4");
  expect(text).toContain("isolated = true");
  expect(served).toContain("onnx/model_quantized.onnx");

  const [warmUp, ...passes] = parseDoneLine(text, "all");
  const result = summarize(passes);
  const baseline = parseBaseline(JSON.parse(await readFile(BASELINE_FILE, "utf8")));
  const verdict = compareToBaseline(result.realTimeFactor, baseline);
  const report = {
    path: "wasm-4",
    model: "onnx/model_quantized.onnx (q8)",
    voice: "af_heart",
    audioSeconds: result.audioSeconds,
    passes: passes.map((p) => ({ ...p, realTimeFactor: p.renderSeconds / p.audioSeconds })),
    warmUp,
    realTimeFactor: result.realTimeFactor,
    speed: result.speed,
    baseline: baseline?.realTimeFactor ?? null,
    change: verdict.change,
    ok: verdict.ok,
    message: verdict.message,
    commit: process.env.GITHUB_SHA ?? null,
    run: process.env.GITHUB_RUN_ID ?? null,
  };
  await mkdir("bench-results", { recursive: true });
  await writeFile(RESULT_FILE, `${JSON.stringify(report, null, 2)}\n`);
  const lines = [
    "### Render speed (npm run bench:render)",
    `Path wasm-4 (8-bit Kokoro, WASM, 4 threads), voice af_heart, ${result.audioSeconds.toFixed(1)} s of audio, median of ${passes.length} passes after a warm-up.`,
    `Real-time factor ${result.realTimeFactor.toFixed(3)} (render seconds per audio second; ${result.speed.toFixed(2)}x real time).`,
    verdict.message,
    "CI has no GPU: the graphics-chip (WebGPU) number comes from the iPhone's render_log rows.",
  ];
  console.log(`\n${lines.join("\n")}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n\n")}\n`);
  expect(verdict.ok, verdict.message).toBe(true);
});
