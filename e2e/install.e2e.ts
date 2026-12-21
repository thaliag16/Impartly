// Impartly installs like an app and fails gracefully offline (polish iteration 3; Thalia,
// 2026-12-21: "lets make this a web app").
//
// 1. A web app manifest, served to anyone (the home-screen installer fetches it signed out):
//    name, standalone display, the theme's sand as background and theme colour, and PNG
//    icons at 192 and 512 px that really are those sizes.
// 2. Every page names the manifest, a theme colour and a 180 px apple-touch-icon (the
//    iPhone home screen ignores the manifest's icons).
// 3. Offline, a page that cannot load shows Impartly's own offline screen, in the theme,
//    instead of the browser's error page. Served by a service worker that handles page
//    navigations only and caches nothing private.
import { expect, test, type APIRequestContext } from "@playwright/test";
import { signIn } from "./sign-in";

const SAND = "#F4E8D3";

/** Width and height from a PNG's IHDR chunk. */
function pngSize(buf: Buffer): { width: number; height: number } {
  expect(buf.subarray(1, 4).toString("latin1")).toBe("PNG");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

async function png(request: APIRequestContext, url: string) {
  const r = await request.get(url, { maxRedirects: 0 });
  expect(r.status(), url).toBe(200);
  expect(r.headers()["content-type"], url).toContain("image/png");
  return pngSize(await r.body());
}

test("the manifest is public and describes an installable app with real icons", async ({ playwright, baseURL }) => {
  const request = await playwright.request.newContext({ baseURL }); // no session cookie
  const r = await request.get("/manifest.webmanifest", { maxRedirects: 0 });
  expect(r.status()).toBe(200);
  const m = await r.json();
  expect(m.name).toBe("Impartly");
  expect(m.short_name).toBe("Impartly");
  expect(m.display).toBe("standalone");
  expect(m.start_url).toBe("/");
  expect(String(m.background_color).toUpperCase()).toBe(SAND);
  expect(String(m.theme_color).toUpperCase()).toBe(SAND);
  const sizes = (m.icons as { src: string; sizes: string; type: string }[]).map((i) => i.sizes).sort();
  expect(sizes).toEqual(["192x192", "512x512"]);
  for (const icon of m.icons as { src: string; sizes: string; type: string }[]) {
    expect(icon.type).toBe("image/png");
    const [w, h] = icon.sizes.split("x").map(Number);
    expect(await png(request, icon.src)).toEqual({ width: w, height: h });
  }
  await request.dispose();
});

test("every page names the manifest, a theme colour and a 180 px home-screen icon", async ({ page, playwright, baseURL }) => {
  const request = await playwright.request.newContext({ baseURL });
  for (const path of ["/login", "/"]) {
    if (path === "/") await signIn(page, "/");
    else await page.goto(path);
    await expect(page.locator('head link[rel="manifest"]')).toHaveAttribute("href", /\/manifest\.webmanifest/);
    const theme = await page.locator('head meta[name="theme-color"]').getAttribute("content");
    expect(theme?.toUpperCase(), path).toBe(SAND);
    const apple = await page.locator('head link[rel="apple-touch-icon"]').getAttribute("href");
    expect(apple, path).toBeTruthy();
    expect(await png(request, apple!)).toEqual({ width: 180, height: 180 });
  }
  await request.dispose();
});

test("offline, a page that cannot load shows Impartly's own offline screen", async ({ page, context }) => {
  await signIn(page, "/");
  // The service worker installs on the first page and takes control of it.
  await page.waitForFunction(async () => {
    const reg = await navigator.serviceWorker?.ready;
    return !!reg?.active && !!navigator.serviceWorker.controller;
  }, undefined, { timeout: 15_000 });

  await context.setOffline(true);
  try {
    await page.goto("/newsletters");
    await expect(page.getByRole("heading", { level: 1, name: "You're offline" })).toBeVisible();
    // The theme loaded from the cache too: the wordmark is in the pixel headline font.
    await expect(page.locator(".px-wordmark")).toHaveCSS("font-family", /Pixelify Sans/);
    await expect(page.getByRole("link", { name: "Try again" })).toHaveAttribute("href", "/newsletters");
  } finally {
    await context.setOffline(false);
  }
  // Back online, the same address loads the real page.
  await page.goto("/newsletters");
  await expect(page.getByRole("heading", { level: 1, name: "Newsletters" })).toBeVisible();
});

test("the service worker and the offline page are public; the worker caches no API or page data", async ({ playwright, baseURL }) => {
  const request = await playwright.request.newContext({ baseURL });
  const sw = await request.get("/sw.js", { maxRedirects: 0 });
  expect(sw.status()).toBe(200);
  expect(sw.headers()["content-type"]).toContain("javascript");
  const code = await sw.text();
  // Only navigations fall back, and only the shell is cached: no /api, no Supabase, no audio cache.
  expect(code).toContain('request.mode !== "navigate"');
  expect(code).not.toMatch(/\/api\//);
  expect(code).not.toContain("impartly-briefing-audio");
  const offline = await request.get("/offline", { maxRedirects: 0 });
  expect(offline.status()).toBe(200);
  await request.dispose();
});
