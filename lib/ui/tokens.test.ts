// lib/ui/tokens.ts reads colours from app/theme.css for the manifest, the theme-color tag
// and the generated icons (polish iteration 3), so those never hold a colour of their own.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { parseTokens, token } = await import("./tokens");

describe("theme tokens as plain values", () => {
  it("reads every --name: #rrggbb in :root, uppercased, and ignores comments and other blocks", () => {
    const css = `/* --fake: #000000; */\n:root {\n  --sand: #f4e8d3; /* bg */\n  --border: 3px solid var(--ink);\n}\n.x { --other: #123456; }`;
    expect(parseTokens(css)).toEqual({ sand: "#F4E8D3" });
  });

  it("refuses a theme with no :root block", () => {
    expect(() => parseTokens(".x { color: red }")).toThrow(/:root/);
  });

  it("gives the real theme's sand, mocha green and watermelon", () => {
    expect(token("sand")).toMatch(/^#[0-9A-F]{6}$/);
    expect([token("sand"), token("mocha-green"), token("watermelon")]).toEqual(
      expect.arrayContaining([expect.stringMatching(/^#/)]),
    );
    expect(new Set([token("sand"), token("mocha-green"), token("watermelon")]).size).toBe(3);
  });
});
