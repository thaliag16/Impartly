import { describe, expect, it } from "vitest";
import {
  KOKORO_SAMPLE_RATE,
  RENDER_BUDGET,
  checkBriefingBudget,
  clipBytes,
  flagBriefings,
  summaryCostPerBriefing,
  summarySpend,
  type BudgetRow,
} from "./render-budget";

const DELIVERY = "2026-11-24T15:00:00.000Z";

const row = (over: Partial<BudgetRow> = {}): BudgetRow => ({
  deliveryAt: DELIVERY,
  audioSeconds: 180,
  renderedAudioSeconds: 180,
  renderSeconds: 90,
  ...over,
});

describe("render budget (GOAL.md section 6)", () => {
  it("rendering costs the server nothing: the money budget for rendering is $0", () => {
    expect(RENDER_BUDGET.serverCostUsd).toBe(0);
    expect(checkBriefingBudget([row()]).serverCostUsd).toBe(0);
  });

  it("the summarizer's share of $5 a month leaves room for Phase 3 answers", () => {
    // 31 briefings a month at the per-briefing limit stay under the $5 monthly target.
    expect(RENDER_BUDGET.maxSummaryCostUsd * 31).toBeLessThan(5);
    expect(RENDER_BUDGET.maxSummaryCostUsd).toBeGreaterThan(0);
  });

  it("stored clips are 16-bit mono at Kokoro's 24 kHz: 48,000 bytes per second (run 33)", () => {
    expect(KOKORO_SAMPLE_RATE).toBe(24_000);
    expect(clipBytes(1)).toBe(48_000); // 16-bit clips (run 33)
    expect(clipBytes(60)).toBe(2_880_000);
    // The storage limit is about 26 minutes of audio.
    expect(RENDER_BUDGET.maxClipBytes / clipBytes(60)).toBeCloseTo(52.08, 1);
  });

  it("a typical briefing is within budget", () => {
    const b = checkBriefingBudget([row()]);
    expect(b).toMatchObject({ deliveryAt: DELIVERY, renders: 1, renderSeconds: 90, realTimeFactor: 0.5, over: [] });
    expect(b.clipBytes).toBe(clipBytes(180));
  });

  it("flags a device rendering slower than real time", () => {
    expect(checkBriefingBudget([row({ renderSeconds: 180 })]).over).toEqual([]); // exactly 1.0x
    expect(checkBriefingBudget([row({ renderSeconds: 181 })]).over).toEqual(["real_time_factor"]);
  });

  it("flags a wait over the render-time limit, summed over every render of the briefing", () => {
    const long = { audioSeconds: 1200, renderedAudioSeconds: 600 };
    expect(checkBriefingBudget([row({ ...long, renderSeconds: 150 }), row({ ...long, renderSeconds: 150 })]).over).toEqual([]);
    const b = checkBriefingBudget([row({ ...long, renderSeconds: 150 }), row({ ...long, renderSeconds: 151 })]);
    expect(b.renderSeconds).toBe(301);
    expect(b.renders).toBe(2);
    expect(b.over).toEqual(["render_time"]);
  });

  it("flags a briefing whose clips would take more than the storage limit", () => {
    const limitSeconds = RENDER_BUDGET.maxClipBytes / clipBytes(1);
    expect(checkBriefingBudget([row({ audioSeconds: limitSeconds, renderedAudioSeconds: 600, renderSeconds: 60 })]).over).toEqual([]);
    expect(
      checkBriefingBudget([row({ audioSeconds: limitSeconds + 1, renderedAudioSeconds: 600, renderSeconds: 60 })]).over,
    ).toEqual(["storage"]);
  });

  it("storage is the largest single render, not the sum (old voices' clips are pruned)", () => {
    const b = checkBriefingBudget([row({ audioSeconds: 900 }), row({ audioSeconds: 1000 })]);
    expect(b.clipBytes).toBe(clipBytes(1000));
  });

  it("the real-time factor is device time over newly rendered audio only (cached clips are free)", () => {
    const b = checkBriefingBudget([row({ audioSeconds: 600, renderedAudioSeconds: 60, renderSeconds: 30 })]);
    expect(b.realTimeFactor).toBe(0.5);
  });

  it("can report every flag at once", () => {
    // 4000 s is 192 MB of 16-bit clips, over the 150 MB storage limit.
    const b = checkBriefingBudget([row({ audioSeconds: 4000, renderedAudioSeconds: 200, renderSeconds: 400 })]);
    expect(b.over).toEqual(["real_time_factor", "render_time", "storage"]);
  });

  it("refuses an empty list or rows of more than one briefing", () => {
    expect(() => checkBriefingBudget([])).toThrow(/at least one/);
    expect(() => checkBriefingBudget([row(), row({ deliveryAt: "2026-11-25T15:00:00.000Z" })])).toThrow(/one briefing/);
  });

  it("flagBriefings groups by delivery and lists only those over budget, newest first", () => {
    const rows = [
      row({ deliveryAt: "2026-11-22T15:00:00.000Z", renderSeconds: 400, audioSeconds: 600, renderedAudioSeconds: 600 }),
      row({ deliveryAt: "2026-11-23T15:00:00.000Z" }),
      row({ deliveryAt: "2026-11-24T15:00:00.000Z", renderSeconds: 200 }),
    ];
    expect(flagBriefings(rows).map((b) => [b.deliveryAt, b.over])).toEqual([
      ["2026-11-24T15:00:00.000Z", ["real_time_factor"]],
      ["2026-11-22T15:00:00.000Z", ["render_time"]],
    ]);
    expect(flagBriefings([row()])).toEqual([]);
  });

  describe("summarizer cost per briefing, from the recorded usage (summary_usage, run 27)", () => {
    it("sums the cost the provider reported for the briefing's summaries", () => {
      expect(summarySpend([{ cost_usd: "0.0001" }, { cost_usd: 0.0002 }, { cost_usd: null }])).toEqual({
        costUsd: 0.0003,
        summaries: 3,
        unreported: 1,
      });
      // Nothing reported: unknown, not $0.
      expect(summarySpend([{ cost_usd: null }])).toEqual({ costUsd: null, summaries: 1, unreported: 1 });
      expect(summarySpend([])).toEqual({ costUsd: null, summaries: 0, unreported: 0 });
      // Junk is not money.
      expect(summarySpend([{ cost_usd: "abc" }, { cost_usd: -1 }, { cost_usd: "Infinity" }]).costUsd).toBeNull();
    });

    it("flags a briefing whose summaries cost more than the per-briefing limit", () => {
      expect(checkBriefingBudget([row()]).summaryCostUsd).toBeNull();
      expect(checkBriefingBudget([row()], { costUsd: 0.004 })).toMatchObject({ summaryCostUsd: 0.004, over: [] });
      expect(checkBriefingBudget([row()], { costUsd: RENDER_BUDGET.maxSummaryCostUsd }).over).toEqual([]);
      expect(checkBriefingBudget([row()], { costUsd: 0.1001 }).over).toEqual(["summary_cost"]);
      expect(checkBriefingBudget([row()], { costUsd: null }).over).toEqual([]);
    });
  });

  describe("summarizer cost per briefing", () => {
    // Measured, not invented: the real-model summary eval runs logged in PROGRESS.md
    // ("Summary eval history"), 20 summaries each, cost as the provider reported it.
    const EVAL_RUNS_USD = [0.00654, 0.00274, 0.00278, 0.01443, 0.0025];

    it("projects the cost of a full briefing (30 summaries, the pipeline's cap) from a measured run", () => {
      expect(summaryCostPerBriefing({ costUsd: 0.01, summaries: 20 })).toBeCloseTo(0.015, 6);
      expect(summaryCostPerBriefing({ costUsd: 0.01, summaries: 20 }, 10)).toBeCloseTo(0.005, 6);
    });

    it("every measured eval run, scaled to a full briefing, is within the per-briefing budget", () => {
      for (const costUsd of EVAL_RUNS_USD) {
        expect(summaryCostPerBriefing({ costUsd, summaries: 20 })).toBeLessThanOrEqual(RENDER_BUDGET.maxSummaryCostUsd);
      }
      // The worst one (thinking came back on) is about 2 cents.
      expect(summaryCostPerBriefing({ costUsd: Math.max(...EVAL_RUNS_USD), summaries: 20 })).toBeCloseTo(0.0216, 3);
    });

    it("refuses nonsense input", () => {
      expect(() => summaryCostPerBriefing({ costUsd: -1, summaries: 20 })).toThrow();
      expect(() => summaryCostPerBriefing({ costUsd: 0.01, summaries: 0 })).toThrow();
      expect(() => summaryCostPerBriefing({ costUsd: Number.NaN, summaries: 20 })).toThrow();
    });
  });
});
