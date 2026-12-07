// Every variable in .env.example must be read by the app, a script, a migration or a
// workflow (run 49). A self-hoster who fills in a variable that nothing reads thinks they
// changed something when they did not (CONVERSATION_MODEL did exactly that: the answer
// model is fixed in lib/answer/claude.ts).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const SOURCE_DIRS = ["app", "lib", "scripts", "supabase", ".github"];
const SOURCE_FILE = /\.(ts|tsx|mjs|js|sql|ya?ml)$/;
const ROOT_FILES = /^(next\.config|proxy|middleware|playwright\.config|vitest\.config)\.(ts|mjs|js)$/;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (SOURCE_FILE.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

function exampleKeys(text: string): string[] {
  return [...text.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]);
}

describe(".env.example", () => {
  const keys = exampleKeys(readFileSync(join(ROOT, ".env.example"), "utf8"));
  const files = [
    ...SOURCE_DIRS.flatMap((d) => sourceFiles(join(ROOT, d))),
    ...readdirSync(ROOT).filter((n) => ROOT_FILES.test(n)).map((n) => join(ROOT, n)),
  ];
  const corpus = files.map((f) => readFileSync(f, "utf8")).join("\n");

  it("lists variables", () => {
    expect(keys.length).toBeGreaterThan(5);
  });

  it("holds only variables that something reads", () => {
    const unused = keys.filter((k) => !new RegExp(`\\b${k}\\b`).test(corpus));
    expect(unused).toEqual([]);
  });

  it("finds a key only at the start of a line, not in comments", () => {
    expect(exampleKeys("# OLD_KEY=1\nNEW_KEY=\n  INDENTED=2\n")).toEqual(["NEW_KEY"]);
  });
});
