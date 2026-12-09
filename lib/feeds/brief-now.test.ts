// Run 44: "Get my briefing now" on the picker. It pulls the newsletters just picked (feeds
// never pulled), summarizes them, then the page opens /listen, which makes the audio.
import { describe, expect, it } from "vitest";
import type { PipelineResult } from "../pipeline/run";
import { BRIEF_NOW_BUDGET_MS, briefNow, fakeBriefNowEnabled } from "./brief-now";

const result = (over: Partial<PipelineResult> = {}): PipelineResult => ({
  userId: "u",
  sources: [],
  connections: [],
  feeds: [],
  summaries: { created: 0, reused: 0, failed: 0, deferred: 0 },
  ...over,
});
const feed = (outcome: "pulled" | "done", stored: number) => ({ outcome, stored }) as PipelineResult["feeds"][number];

describe("briefNow", () => {
  it("pulls only new feeds within the time budget, and says how many issues and summaries it made", async () => {
    let options: unknown;
    const out = await briefNow("u", async (userId, opts) => {
      expect(userId).toBe("u");
      options = opts;
      return result({ feeds: [feed("done", 0), feed("pulled", 2)], summaries: { created: 2, reused: 0, failed: 0, deferred: 0 }, schedule: { notStarted: 0, summariesNotStarted: 0, retryAt: null } });
    });
    expect(options).toEqual({ onlyNewFeeds: true, budgetMs: BRIEF_NOW_BUDGET_MS });
    expect(out).toEqual({ ok: true, newIssues: 2, summaries: 2, more: false });
  });

  it("says when some were left for the scheduled pull (out of time or over the caps)", async () => {
    const late = await briefNow("u", async () =>
      result({ feeds: [feed("pulled", 3)], summaries: { created: 1, reused: 0, failed: 0, deferred: 0 }, schedule: { notStarted: 1, summariesNotStarted: 1, retryAt: null } }),
    );
    expect(late).toEqual({ ok: true, newIssues: 3, summaries: 1, more: true });
    const capped = await briefNow("u", async () => result({ summaries: { created: 30, reused: 0, failed: 0, deferred: 1 } }));
    expect(capped).toMatchObject({ more: true });
  });

  it("reports a failure without its details", async () => {
    expect(await briefNow("u", async () => Promise.reject(new Error("SUMMARY_API_KEY missing: secret")))).toEqual({ ok: false, error: "failed" });
  });
});

describe("fakeBriefNowEnabled", () => {
  it("is on only with the UI-test flag, and never on Vercel", () => {
    expect(fakeBriefNowEnabled({ IMPARTLY_E2E_FAKE_WEB: "1" })).toBe(true);
    expect(fakeBriefNowEnabled({ IMPARTLY_E2E_FAKE_WEB: "1", VERCEL: "1" })).toBe(false);
    expect(fakeBriefNowEnabled({})).toBe(false);
  });
});
