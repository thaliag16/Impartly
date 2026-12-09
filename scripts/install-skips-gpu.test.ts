// Every CI workflow that installs packages skips the speech runtime's GPU download (run 61).
// On Linux x64, onnxruntime-node's install script downloads its CUDA build unless told to
// skip; Impartly never uses it and the download fails. `.npmrc` sets the skip, but npm warns
// that unknown project settings "will stop working in the next major version of npm", so
// the workflows also set ONNXRUNTIME_NODE_INSTALL_CUDA, which the script reads directly.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WORKFLOWS = join(__dirname, "..", ".github", "workflows");
const files = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f));
const installing = files.filter((f) => /^\s*run:\s*npm (ci|install)\b/m.test(readFileSync(join(WORKFLOWS, f), "utf8")));

/** The workflow's top-level `env:` block (two-space indented keys under it). */
function topLevelEnv(text: string): Record<string, string> {
  const m = text.match(/^env:\n((?: {2}\S.*\n?)+)/m);
  if (!m) return {};
  return Object.fromEntries(
    m[1]
      .split("\n")
      .map((l) => l.match(/^ {2}([A-Z0-9_]+):\s*"?([^"#\s]*)"?/))
      .filter((x): x is RegExpMatchArray => !!x)
      .map((x) => [x[1], x[2]]),
  );
}

describe("CI installs", () => {
  it("finds the workflows that install packages", () => {
    expect(installing.length).toBeGreaterThanOrEqual(3);
  });

  it.each(installing)("%s skips the GPU download for every job", (file) => {
    expect(topLevelEnv(readFileSync(join(WORKFLOWS, file), "utf8")).ONNXRUNTIME_NODE_INSTALL_CUDA).toBe("skip");
  });

  it("keeps the .npmrc skip for local and Vercel installs", () => {
    expect(readFileSync(join(__dirname, "..", ".npmrc"), "utf8")).toMatch(/^onnxruntime-node-install-cuda=skip$/m);
  });
});
