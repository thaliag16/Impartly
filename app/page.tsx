// Home: says how Impartly works in three steps and leads to the next one (run 46, Thalia:
// "make sure the app is intuitive and simple to follow"). With no newsletters on, the one
// main action is "Pick newsletters"; with some on, "Listen to your briefing". The sign-in
// proxy keeps this page for signed-in users; the newsletter count is read under RLS.
// Run 58: with more than one report, home lists each one (its name and time) to listen to,
// and every visitor gets a link to Reports.
// Polish iteration 8: with a briefing ready, Home follows the Main mockup (GOAL.md 1a): a
// "Today's briefing" card (about how long, how many newsletters, voice and speed, one
// watermelon Play) and "In today's mix". The three steps stay for before the first briefing.

import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fromDbTime, timeLabel } from "../lib/schedule/delivery";
import { speedLabel, VOICE_LABELS } from "../lib/briefing/settings";
import { briefingAtAGlance, readyLabel, type BriefingGlance } from "../lib/briefing/today";
import { loadDeliverySettings } from "../lib/schedule/settings";
import { loadListenData } from "./listen/data";
import { PlayIcon } from "./ui/icons";
import { createComponentClient } from "../lib/supabase/server";

export const dynamic = "force-dynamic";

interface HomeReport {
  id: string;
  name: string;
  time: string;
}

/** The user's reports, oldest first (own rows, RLS); empty when the read fails. */
async function reportsOf(client: SupabaseClient | null): Promise<HomeReport[]> {
  if (!client) return [];
  const { data, error } = await client.from("reports").select("id, name, delivery_time, created_at").order("created_at");
  if (error || !data) return [];
  return (data as { id: string; name: string; delivery_time: string; created_at: string }[])
    .slice()
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    .flatMap((r) => {
      const t = fromDbTime(r.delivery_time);
      return t ? [{ id: r.id, name: r.name, time: timeLabel(t) }] : [];
    });
}

async function newslettersOn(client: SupabaseClient | null): Promise<number> {
  if (!client) return 0;
  const { data, error } = await client.from("web_feeds").select("included");
  if (error || !data) return 0;
  return (data as { included: boolean }[]).filter((f) => f.included).length;
}

interface Today {
  glance: BriefingGlance;
  /** "Ready 7:00 AM", or null when the time or zone can't be read. */
  ready: string | null;
  voice: string;
  speed: string;
}

/** Today's briefing at a glance, or null when there is none yet (or it could not be read). */
async function todayOf(client: SupabaseClient | null, picked: boolean): Promise<Today | null> {
  if (!client || !picked) return null;
  const [data, delivery] = await Promise.all([loadListenData(client).catch(() => null), loadDeliverySettings(client).catch(() => null)]);
  if (!data || data.empty) return null;
  const glance = briefingAtAGlance(data.script, data.speed);
  if (glance.newsletters.length === 0) return null;
  const ready = readyLabel(data.deliveryAt, delivery?.timezone ?? "UTC", new Date());
  return { glance, ready, voice: VOICE_LABELS[data.voice], speed: speedLabel(data.speed) };
}

function TodayCard({ today }: { today: Today }) {
  const { glance } = today;
  const count = glance.newsletters.length;
  return (
    <>
      <section className="px-today" aria-labelledby="today-heading">
        <div className="px-header">
          <h2 id="today-heading" className="px-label">
            Today&apos;s briefing
          </h2>
          {today.ready ? (
            <span className="px-label" data-testid="today-ready">
              {today.ready}
            </span>
          ) : null}
        </div>
        <div className="px-today-row">
          {/* An estimate from the words (lib/briefing/today.ts): "About" for screen readers. */}
          <span className="px-today-length">
            <span className="px-visually-hidden">About </span>
            {glance.minutes}
            <small> min</small>
          </span>
          <Link href="/listen" className="px-btn px-btn-primary px-today-play" data-testid="home-main" aria-label="Listen to your briefing">
            <PlayIcon />
          </Link>
        </div>
        <span className="px-body">
          {count} newsletter{count === 1 ? "" : "s"} · voice: {today.voice} · {today.speed}
        </span>
      </section>
      <section className="px-field" aria-labelledby="mix-heading">
        <h2 id="mix-heading" className="px-label px-muted">
          In today&apos;s mix
        </h2>
        <ul className="px-list" aria-labelledby="mix-heading">
          {glance.newsletters.map((n, i) => (
            <li key={`${i}-${n.title}`}>
              <span className="px-grow px-body">{n.title}</span>
              <span className="px-label">
                <span className="px-visually-hidden">About </span>
                {n.minutes} min
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

export default async function Home() {
  const client = await createComponentClient();
  const [on, reports] = await Promise.all([newslettersOn(client), reportsOf(client)]);
  const picked = on > 0;
  const today = await todayOf(client, picked);
  return (
    <main className="px-page">
      <header className="px-header">
        <span className="px-wordmark">impartly</span>
      </header>
      {today ? (
        <>
          <h1 className="px-h1">Your briefing is ready.</h1>
          <TodayCard today={today} />
        </>
      ) : (
        <>
          <div className="px-field">
            <h1 className="px-h1">Your newsletters, read to you.</h1>
            <ol className="px-list" aria-label="How it works">
              <li>
                <span className="px-grow">
                  <strong>1. Pick newsletters</strong>
                  <span className="px-note">
                    {picked ? `${on} newsletter${on === 1 ? "" : "s"} on.` : "Start here."}
                  </span>
                </span>
              </li>
              <li>
                <span className="px-grow">
                  <strong>2. Get your briefing</strong>
                  <span className="px-note">
                    Ready every day at your delivery time, or right away when you press Continue.
                  </span>
                </span>
              </li>
              <li>
                <span className="px-grow">
                  <strong>3. Listen and ask</strong>
                  <span className="px-note">Tap Ask to ask about what you hear.</span>
                </span>
              </li>
            </ol>
          </div>
          <Link href={picked ? "/listen" : "/newsletters"} className="px-btn px-btn-primary" data-testid="home-main">
            {picked ? "Listen to your briefing" : "Pick newsletters"}
          </Link>
        </>
      )}
      {reports.length > 1 ? (
        <section className="px-field" aria-labelledby="reports-heading">
          <h2 id="reports-heading" className="px-label">
            Your reports
          </h2>
          <ul className="px-list" aria-label="Your reports">
            {reports.map((r) => (
              <li key={r.id}>
                <Link href={`/listen?report=${r.id}`} className="px-btn" aria-label={`Listen to ${r.name}, ${r.time}`}>
                  {r.name}
                </Link>
                <span className="px-label px-muted">{r.time}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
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
        <Link href="/reports" className="px-btn">
          Reports
        </Link>
        <Link href="/settings" className="px-btn">
          Delivery time
        </Link>
        <Link href="/mail" className="px-btn">
          Mail connection
        </Link>
      </nav>
      <p className="px-note">
        <Link href="/privacy">Privacy</Link>: what Impartly keeps and sends.
      </p>
    </main>
  );
}
