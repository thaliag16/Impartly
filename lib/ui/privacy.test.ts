// The privacy page (app/privacy/page.tsx) says "This version of Impartly sends no product
// analytics". That stays true only while nothing calls the analytics sender; if something
// starts to, this fails until the page says what is sent (polish iteration 4).
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..", "..");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(path.join(ROOT, dir))) {
    const rel = path.join(dir, name);
    if (statSync(path.join(ROOT, rel)).isDirectory()) out.push(...sourceFiles(rel));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(rel);
  }
  return out;
}

describe("the privacy page matches what is sent", () => {
  const page = readFileSync(path.join(ROOT, "app", "privacy", "page.tsx"), "utf8");
  const SENDER = /\bcaptureEvent\b|lib\/analytics|\.\.\/analytics/;
  const callers = [...sourceFiles("app"), ...sourceFiles("lib")]
    .filter((f) => !f.startsWith(path.join("lib", "analytics")))
    .filter((f) => f !== path.join("app", "privacy", "page.tsx")) // names the module in a comment
    .filter((f) => SENDER.test(readFileSync(path.join(ROOT, f), "utf8")));

  it("says no analytics are sent only while nothing sends them", () => {
    if (page.includes("sends no product analytics")) expect(callers).toEqual([]);
    else expect(page).toMatch(/PostHog/);
  });

  it("the caller search finds an import of the analytics module (control)", () => {
    expect(SENDER.test('import { captureEvent } from "../../lib/analytics/posthog";')).toBe(true);
  });
});
