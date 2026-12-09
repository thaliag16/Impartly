// The player (GOAL.md Phase 2): the latest briefing as one queue, with the lock-screen
// controls. The look follows the Player mockup (GOAL.md 1a). The server loads the script
// and the user's voice and speed; the browser renders any missing audio ahead (Kokoro in a
// worker, stored in Cache Storage) and plays it (./player-view.tsx).

import { redirect } from "next/navigation";
import { answersAvailability, answersLeftToday } from "../../lib/answer/availability";
import { answersPerDayFromEnv } from "../../lib/answer/prompt";
import { createComponentClient, getComponentUser } from "../../lib/supabase/server";
import { briefNowAction } from "../newsletters/actions";
import { logRenderAction } from "./actions";
import { fakeRendererEnabled, loadListenData } from "./data";
import { PlayerView } from "./player-view";

export const dynamic = "force-dynamic";
// "Get my briefing now" in the empty state pulls and summarizes inside one server action.
export const maxDuration = 60;

export default async function ListenPage({ searchParams }: { searchParams: Promise<{ report?: string | string[] }> }) {
  const client = await createComponentClient();
  const user = await getComponentUser(client);
  if (!client || !user) redirect("/login?next=%2Flisten");

  // Which report to play (run 56); the loader checks it is one of the user's own.
  const { report } = await searchParams;
  const data = await loadListenData(client, typeof report === "string" ? report : undefined);
  if (!data) {
    return (
      <main className="px-page">
        <h1 className="px-h1">Now playing</h1>
        <p className="px-alert" role="alert">
          Could not load your briefing. Reload the page to try again.
        </p>
      </main>
    );
  }
  return (
    <PlayerView
      // A new report is a new briefing: start the player afresh.
      key={data.reportId ?? "briefing"}
      script={data.script}
      voice={data.voice}
      speed={data.speed}
      deliveryAt={data.deliveryAt}
      fakeRenderer={fakeRendererEnabled()}
      logRender={logRenderAction}
      emptyOffer={data.empty ? (data.feedsOn > 0 ? "brief" : "pick") : null}
      briefNow={briefNowAction}
      answers={answersAvailability(process.env)}
      answersLeft={answersLeftToday(answersPerDayFromEnv(process.env.MAX_ANSWERS_PER_DAY), data.answersToday)}
      reports={data.reports}
      reportId={data.reportId}
    />
  );
}
