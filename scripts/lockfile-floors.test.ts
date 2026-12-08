// Every locked copy of a package with a published advisory must be at or above the patched
// version (run 59). Dependabot flagged tar (a runtime dependency of the speech runtime's
// install script), cross-spawn and minimatch (lint tools). package.json "overrides" pins
// them; this test fails if a lockfile refresh or a new dependency brings an old copy back.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Lowest patched version per package, from the GitHub advisories.
const FLOORS: Record<string, string> = {
  tar: "8.0.2",
  "cross-spawn": "7.1.1",
  minimatch: "11.0.10",
};

// minimatch has older major lines (3.x, 9.x, 10.x) with their own fixes; the advisory
// covers 11.0.6–11.0.9 only, so only 11.x copies are held to the floor.
const SAME_MAJOR_ONLY = new Set(["minimatch"]);

function parse(v: string): number[] {
  return v.split("-")[0].split(".").map(Number);
}

function atLeast(v: string, floor: string): boolean {
  const a = parse(v);
  const b = parse(floor);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true;
}

type Lock = { packages: Record<string, { version?: string }> };

const lock = JSON.parse(readFileSync(join(__dirname, "..", "package-lock.json"), "utf8")) as Lock;

function copies(name: string): { path: string; version: string }[] {
  return Object.entries(lock.packages)
    .filter(([path, p]) => path.endsWith(`node_modules/${name}`) && p.version)
    .map(([path, p]) => ({ path, version: p.version as string }));
}

describe("package-lock.json", () => {
  for (const [name, floor] of Object.entries(FLOORS)) {
    it(`locks ${name} at ${floor} or later`, () => {
      const found = copies(name);
      expect(found.length).toBeGreaterThan(0);
      const held = SAME_MAJOR_ONLY.has(name)
        ? found.filter((c) => parse(c.version)[0] === parse(floor)[0])
        : found;
      const old = held.filter((c) => !atLeast(c.version, floor));
      expect(old).toEqual([]);
    });
  }
});
