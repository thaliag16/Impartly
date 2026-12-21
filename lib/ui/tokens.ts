// The theme's colour tokens, read from app/theme.css (GOAL.md 1a: the ONE place colour
// values live). For the few places that need a colour as a plain value rather than CSS:
// the web app manifest, the theme-color meta tag and the generated home-screen icons
// (polish iteration 3). Server only; read at build time, when those routes are generated.
import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";

export type TokenName = "sand" | "card" | "dune" | "mocha-ink" | "mocha-green" | "sage" | "watermelon" | "blush";

let cache: Record<string, string> | null = null;

/** Every `--name: #rrggbb;` in theme.css's :root block, by name. */
export function parseTokens(css: string): Record<string, string> {
  const root = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/:root\s*\{([^}]*)\}/);
  if (!root) throw new Error("app/theme.css has no :root block");
  const out: Record<string, string> = {};
  for (const m of root[1].matchAll(/--([a-z-]+)\s*:\s*(#[0-9a-f]{6})\s*;/gi)) out[m[1]] = m[2].toUpperCase();
  return out;
}

export function token(name: TokenName): string {
  cache ??= parseTokens(readFileSync(path.join(process.cwd(), "app", "theme.css"), "utf8"));
  const value = cache[name];
  if (!value) throw new Error(`app/theme.css has no --${name} colour`);
  return value;
}
