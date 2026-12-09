// "Get my briefing now" on the picker (run 44, Thalia: "you pick your newsletters, then you
// should get to receive your briefing too instantly", with "one button does both"). It
// pulls the newsletters the user just picked (web feeds never pulled before; a first pull
// takes each one's newest issue) and summarizes them, inside one server action's time.
// The page then opens /listen, which makes the audio. Anything left over (out of time or
// over the per-run caps) is picked up by the scheduled pull as usual. Pressing it again
// does nothing new: those feeds have been pulled. Discovery is already rate-limited, so
// the number of new feeds, and so of paid summaries, is bounded.
import type { PipelineResult } from "../pipeline/run";

/** Leaves room inside the page's 60 s maxDuration for the rest of the request. */
export const BRIEF_NOW_BUDGET_MS = 50_000;

export type BriefNowOutcome =
  | { ok: true; newIssues: number; summaries: number; more: boolean }
  | { ok: false; error: "signed_out" | "failed" };

export type BriefNowRun = (userId: string, options: { onlyNewFeeds: true; budgetMs: number }) => Promise<PipelineResult>;

export async function briefNow(userId: string, run: BriefNowRun): Promise<BriefNowOutcome> {
  try {
    const r = await run(userId, { onlyNewFeeds: true, budgetMs: BRIEF_NOW_BUDGET_MS });
    const newIssues = r.feeds.reduce((sum, f) => sum + (f.outcome === "pulled" ? f.stored : 0), 0);
    const left = (r.schedule?.notStarted ?? 0) + (r.schedule?.summariesNotStarted ?? 0) + r.summaries.deferred;
    return { ok: true, newIssues, summaries: r.summaries.created, more: left > 0 };
  } catch {
    return { ok: false, error: "failed" };
  }
}

/** UI tests only: the fake Supabase has no pipeline, so a stand-in pull reports nothing new. */
export function fakeBriefNowEnabled(env: Record<string, string | undefined>): boolean {
  return env.IMPARTLY_E2E_FAKE_WEB === "1" && !env.VERCEL;
}

export const fakeBriefNowRun: BriefNowRun = async (userId) => ({
  userId,
  sources: [],
  connections: [],
  feeds: [],
  summaries: { created: 0, reused: 0, failed: 0, deferred: 0 },
});
