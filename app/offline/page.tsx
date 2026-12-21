// The offline screen (polish iteration 3). The service worker (public/sw.js) shows it when a
// page cannot load for want of a connection, instead of the browser's error page. Public
// and static: it holds no user data, so it is safe to keep on the device.
import { TryAgain } from "./try-again";

export const dynamic = "force-static";

export default function OfflinePage() {
  return (
    <main className="px-page">
      <header className="px-header">
        <span className="px-wordmark">impartly</span>
      </header>
      <div className="px-field">
        <span className="px-label px-muted">No connection</span>
        <h1 className="px-h1">You&apos;re offline</h1>
        <p className="px-body">
          Impartly needs the internet to fetch your newsletters and load your briefing. Check your Wi-Fi or mobile data,
          then try again.
        </p>
      </div>
      <TryAgain />
    </main>
  );
}
