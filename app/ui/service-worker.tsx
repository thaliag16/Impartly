"use client";

// Registers the service worker (public/sw.js) in production builds: it shows the offline
// screen when a page cannot load. A browser without service workers, or a failed
// registration, just keeps the browser's own offline page; nothing else depends on it.
import { useEffect } from "react";

export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }, []);
  return null;
}
