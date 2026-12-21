"use client";

// "Try again" goes back to the address that failed to load (the offline screen is shown in
// its place, so that address is this page's own); on the server, and at /offline itself,
// home.
import { useSyncExternalStore } from "react";

const noSubscription = () => () => undefined;
const failedAddress = () => (window.location.pathname === "/offline" ? "/" : window.location.pathname + window.location.search);

export function TryAgain() {
  const href = useSyncExternalStore(noSubscription, failedAddress, () => "/");
  return (
    <a href={href} className="px-btn px-btn-primary">
      Try again
    </a>
  );
}
