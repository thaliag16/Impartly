// Home: says how Impartly works in three steps and leads to the next one (run 46, Thalia:
// "make sure the app is intuitive and simple to follow"). With no newsletters on, the one
// main action is "Pick newsletters"; with some on, "Listen to your briefing". The sign-in
// proxy keeps this page for signed-in users; the newsletter count is read under RLS.

import Link from "next/link";
import { createComponentClient } from "../lib/supabase/server";

export const dynamic = "force-dynamic";

async function newslettersOn(): Promise<number> {
  const client = await createComponentClient();
  if (!client) return 0;
  const { data, error } = await client.from("web_feeds").select("included");
  if (error || !data) return 0;
  return (data as { included: boolean }[]).filter((f) => f.included).length;
}

export default async function Home() {
  const on = await newslettersOn();
  const picked = on > 0;
  return (
    <main className="px-page">
      <header className="px-header">
        <span className="px-wordmark">impartly</span>
      </header>
      <div className="px-field">
        <h1 className="px-h1">Your newsletters, read to you.</h1>
        <ol className="px-list" aria-label="How it works">
          <li>
            <span className="px-grow">
              <strong>1. Pick newsletters</strong>
              <span className="px-label px-muted">
                {picked ? `${on} newsletter${on === 1 ? "" : "s"} on.` : "Start here."}
              </span>
            </span>
          </li>
          <li>
            <span className="px-grow">
              <strong>2. Get your briefing</strong>
              <span className="px-label px-muted">
                Ready every day at your delivery time, or right away with Get my briefing now.
              </span>
            </span>
          </li>
          <li>
            <span className="px-grow">
              <strong>3. Listen and ask</strong>
              <span className="px-label px-muted">Tap Ask to ask about what you hear.</span>
            </span>
          </li>
        </ol>
      </div>
      <Link href={picked ? "/listen" : "/newsletters"} className="px-btn px-btn-primary" data-testid="home-main">
        {picked ? "Listen to your briefing" : "Pick newsletters"}
      </Link>
      <nav aria-label="More" className="px-row">
        {picked ? (
          <Link href="/newsletters" className="px-btn">
            Change newsletters
          </Link>
        ) : (
          <Link href="/listen" className="px-btn">
            Listen
          </Link>
        )}
        <Link href="/settings" className="px-btn">
          Delivery time
        </Link>
        <Link href="/mail" className="px-btn">
          Mail connection
        </Link>
        <Link href="/spike" className="px-btn">
          Open the audio test
        </Link>
      </nav>
    </main>
  );
}
