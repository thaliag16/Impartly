// Impartly's service worker (polish iteration 3). One job: when a page navigation fails for
// want of a connection, show the offline screen (/offline) instead of the browser's error.
//
// What it keeps on the device: the offline page and the build files it needs (its scripts,
// styles and fonts under /_next/static/, which hold no user data). It never caches pages,
// API answers or anything signed in, and it leaves every other request (APIs, audio, the
// speech models) to the browser as if it were not here. Its cache is "impartly-shell-*",
// so it never touches the briefing audio cache.
const SHELL = "impartly-shell-v1";
const OFFLINE = "/offline";

async function cacheShell() {
  const cache = await caches.open(SHELL);
  const page = await fetch(OFFLINE, { cache: "reload" });
  if (!page.ok) throw new Error("the offline page did not load");
  const html = await page.clone().text();
  const assets = new Set([...html.matchAll(/(?:href|src)="(\/_next\/static\/[^"?#]+)"/g)].map((m) => m[1]));
  // Fonts are named inside the stylesheets, not the page.
  for (const css of [...assets].filter((a) => a.endsWith(".css"))) {
    const text = await (await fetch(css)).text();
    for (const m of text.matchAll(/url\((\/_next\/static\/media\/[^)"'?#]+)\)/g)) assets.add(m[1]);
  }
  await cache.addAll([...assets]);
  await cache.put(OFFLINE, page);
}

self.addEventListener("install", (event) => {
  event.waitUntil(cacheShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("impartly-shell-") && key !== SHELL) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin === self.location.origin && url.pathname.startsWith("/_next/static/")) {
    // Build files are named by their content hash, so a cached copy is always right.
    event.respondWith(caches.match(request, { cacheName: SHELL }).then((hit) => hit ?? fetch(request)));
    return;
  }
  if (request.mode !== "navigate") return;
  event.respondWith(
    fetch(request).catch(async () => (await caches.match(OFFLINE, { cacheName: SHELL })) ?? Response.error()),
  );
});
