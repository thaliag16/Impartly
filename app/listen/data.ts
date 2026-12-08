import "server-only";

// What /listen needs from the server: the signed-in user's latest briefing as a script
// (lib/briefing/load.ts, their own rows under RLS), and their voice and speed
// (lib/briefing/settings.ts). The delivery window's date math is the scheduled pull's own
// SQL, reached through the server-only RPC.

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadLatestBriefing, scriptFor } from "../../lib/briefing/load";
import type { BriefingScript } from "../../lib/briefing/script";
import { DEFAULT_LISTEN_SETTINGS, loadListenSettings } from "../../lib/briefing/settings";
import { leadMinutesFromEnv } from "../../lib/schedule/budget";
import type { BriefingVoice } from "../../lib/speech/pins";
import { adminRpc, createAdminClient } from "../../lib/supabase/admin";

export interface ListenData {
  script: BriefingScript;
  voice: BriefingVoice;
  speed: number;
  deliveryAt: string;
  /** Nothing in the latest briefing, and how many newsletters are switched on (run 45:
   *  the empty briefing offers "Get my briefing now", or the picker when none are on). */
  empty: boolean;
  feedsOn: number;
  /** The user's own answer counts for today (UTC), under RLS; null when the read failed (run 52). */
  answersToday: { answers: number }[] | null;
  /** The report playing, and the user's reports (a choice shows when there are two or more; run 56). */
  reportId: string | null;
  reports: { id: string; name: string }[];
}

export async function loadListenData(client: SupabaseClient, reportId?: string): Promise<ListenData | null> {
  let rpc;
  try {
    rpc = adminRpc(createAdminClient());
  } catch {
    return null; // the server's Supabase key is not configured
  }
  const [briefing, settings, feedsRead, usageRead] = await Promise.all([
    loadLatestBriefing({ user: client, rpc }, { leadMinutes: leadMinutesFromEnv(process.env.PULL_LEAD_MINUTES), reportId }),
    loadListenSettings(client),
    client.from("web_feeds").select("included"),
    client.from("answer_usage").select("answers").eq("day", new Date().toISOString().slice(0, 10)),
  ]);
  if (!briefing.ok) return null;
  const { voice, speed } = settings ?? DEFAULT_LISTEN_SETTINGS;
  const feedsOn = ((feedsRead.data ?? []) as { included: boolean }[]).filter((f) => f.included).length;
  return {
    script: scriptFor(briefing.value),
    voice,
    speed,
    deliveryAt: briefing.value.deliveryAt,
    empty: briefing.value.items.length === 0,
    feedsOn,
    answersToday: usageRead.error ? null : ((usageRead.data ?? []) as { answers: number }[]),
    reportId: briefing.value.reportId,
    reports: briefing.value.reports,
  };
}

/** UI tests only: render with the stand-in tone renderer instead of Kokoro (no model download). */
export const fakeRendererEnabled = () => process.env.IMPARTLY_E2E_FAKE_RENDER === "1";
