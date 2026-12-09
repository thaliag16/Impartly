#!/usr/bin/env node
// A local stand-in for Hugging Face, for the render benchmark only (playwright.bench.config.ts).
//
// The browser worker downloads the Kokoro files from https://huggingface.co/<repo>/resolve/<commit>/...
// The benchmark points huggingface.co at this server (Chromium's --host-resolver-rules) so
// the real files come from the machine: models/ (fetched and verified by
// `npm run fetch:models`) and the kokoro-js package's voices. Playwright's request routing
// cannot carry the 92 MB model (the browser closes above about 60 MB), hence a server.
//
//   * HTTPS on 127.0.0.1 with a throwaway self-signed certificate made at start (openssl);
//     the benchmark's browser context ignores certificate errors for it.
//   * Serves only the pinned repository at the pinned commit, and only files whose SHA-256
//     matches scripts/model-pins.json (checked at start); everything else answers 404.
//   * The worker checks every file's SHA-256 against its pin again, as on the phone.
//   * GET /__health answers 200; GET /__served lists the files served so far.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = process.cwd();
const PORT = Number(process.env.BENCH_MIRROR_PORT ?? 54443);
const VOICES = ["af_heart", "bm_daniel"];

async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/** Maps a request path to a pinned file, or null. Exported for tests. */
export function mirrorPath(pathname, kokoro) {
  const match = /^\/([^/]+\/[^/]+)\/resolve\/([0-9a-f]{40})\/(.+)$/.exec(pathname);
  if (!match || match[1] !== kokoro.repo || match[2] !== kokoro.revision) return null;
  const path = decodeURIComponent(match[3]);
  if (path.split("/").includes("..")) return null;
  return path;
}

async function main() {
  const pins = JSON.parse(await readFile(join(ROOT, "scripts", "model-pins.json"), "utf8"));
  const kokoro = pins.kokoro;
  const voiceSha = Object.fromEntries(
    (await readFile(join(ROOT, "lib", "speech", "pins.ts"), "utf8"))
      .match(/(af_heart|bm_daniel): "([0-9a-f]{64})"/g)
      .map((line) => line.replace(/"/g, "").split(": ")),
  );
  /** path in the repo -> file on disk, verified */
  const files = new Map();
  for (const file of kokoro.files) {
    const disk = join(ROOT, "models", kokoro.repo, file.path);
    if (!(await stat(disk).catch(() => null))) continue;
    if ((await sha256File(disk)) !== file.sha256) throw new Error(`${file.path}: SHA-256 does not match its pin; refusing to serve`);
    files.set(file.path, disk);
  }
  for (const voice of VOICES) {
    const disk = join(ROOT, "node_modules", "kokoro-js", "voices", `${voice}.bin`);
    if ((await sha256File(disk)) !== voiceSha[voice]) throw new Error(`${voice}: SHA-256 does not match its pin; refusing to serve`);
    files.set(`voices/${voice}.bin`, disk);
  }
  console.log(`model mirror: ${files.size} verified files: ${[...files.keys()].join(", ")}`);

  const dir = await mkdtemp(join(tmpdir(), "impartly-mirror-"));
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem"),
    "-subj", "/CN=huggingface.co", "-addext", "subjectAltName=DNS:huggingface.co,IP:127.0.0.1",
  ], { stdio: "ignore" });

  const served = [];
  const server = createServer({ key: await readFile(join(dir, "key.pem")), cert: await readFile(join(dir, "cert.pem")) }, async (req, res) => {
    const { pathname } = new URL(req.url ?? "/", "https://huggingface.co");
    if (pathname === "/__health") return res.writeHead(200).end("ok");
    if (pathname === "/__served") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(served));
    const path = mirrorPath(pathname, kokoro);
    const disk = path && files.get(path);
    if (req.method !== "GET" || !disk) return res.writeHead(404).end();
    const { size } = await stat(disk);
    served.push(path);
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": size,
      "access-control-allow-origin": "*",
      "cross-origin-resource-policy": "cross-origin",
    });
    createReadStream(disk).pipe(res);
  });
  server.listen(PORT, "127.0.0.1", () => console.log(`model mirror: https://127.0.0.1:${PORT}`));
}

if (process.argv[1] && process.argv[1].endsWith("model-mirror.mjs")) {
  main().catch((error) => {
    console.error(`model mirror: ${error.message}`);
    process.exit(1);
  });
}
