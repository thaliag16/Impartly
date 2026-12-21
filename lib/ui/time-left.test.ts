// How long the briefing still needs to render (polish iteration 5's review, item 1): an
// honest estimate on the loading screen while the first listen of the day renders. Measured
// in characters per second of real rendering, so cached sentences (instant) and the first
// render (which carries the model's warm-up) do not skew it; hidden until it has enough to go on.
import { describe, expect, it } from "vitest";
import { createTimeLeft, timeLeftText } from "./time-left";

describe("createTimeLeft", () => {
  it("has no estimate before three sentences have really rendered", () => {
    const t = createTimeLeft([100, 100, 100, 100, 100]);
    expect(t.secondsLeft()).toBeNull();
    t.record(0, true, 10_000);
    t.record(1, true, 12_000);
    expect(t.secondsLeft()).toBeNull();
    t.record(2, true, 14_000);
    expect(t.secondsLeft()).not.toBeNull();
  });

  it("uses the rate after the first render: characters left over characters per second", () => {
    const t = createTimeLeft([100, 100, 100, 100, 100, 100]);
    t.record(0, true, 30_000); // the first render includes the model warm-up: not timed
    t.record(1, true, 32_000); // 100 characters in 2 s
    t.record(2, true, 34_000); // 100 more in 2 s: 50 characters a second
    expect(t.secondsLeft()).toBeCloseTo(300 / 50, 5); // 3 sentences left
  });

  it("weights by length: long sentences left take longer than short ones", () => {
    const short = createTimeLeft([50, 50, 50, 50, 400]);
    const long = createTimeLeft([50, 50, 50, 400, 400]);
    for (const t of [short, long]) {
      t.record(0, true, 0);
      t.record(1, true, 1_000);
      t.record(2, true, 2_000);
    }
    expect(long.secondsLeft()!).toBeGreaterThan(short.secondsLeft()!);
  });

  it("ignores cached sentences in the rate, and counts them as done", () => {
    const t = createTimeLeft([100, 100, 100, 100, 100, 100]);
    t.record(0, false, 0); // from the cache, instantly
    t.record(1, false, 1);
    t.record(2, true, 5_000);
    t.record(3, true, 7_000);
    t.record(4, true, 9_000); // 200 characters in 4 s after the first render
    expect(t.secondsLeft()).toBeCloseTo(100 / 50, 5);
  });

  it("is zero when everything is done, and ignores a sentence recorded twice or out of range", () => {
    const t = createTimeLeft([10, 10, 10]);
    t.record(0, true, 0);
    t.record(1, true, 1_000);
    t.record(1, true, 5_000);
    t.record(7, true, 6_000);
    t.record(2, true, 2_000);
    expect(t.secondsLeft()).toBe(0);
  });

  it("gives no estimate from sentences that finished in a bunch (under 2 s of timed rendering)", () => {
    // Renders finish together when several were in flight: milliseconds apart says nothing
    // about speed, and would promise "less than a minute" for an hour of work.
    const t = createTimeLeft(new Array(100).fill(100));
    t.record(0, true, 10_000);
    t.record(1, true, 10_003);
    t.record(2, true, 10_006);
    expect(t.secondsLeft()).toBeNull();
    t.record(3, true, 12_006); // 2 s of timed rendering: now there is an estimate
    expect(t.secondsLeft()).toBeCloseTo((96 * 100) / (300 / 2.006), 3);
  });

  it("gives no estimate when the clock did not move (no division by zero)", () => {
    const t = createTimeLeft([10, 10, 10, 10]);
    t.record(0, true, 5);
    t.record(1, true, 5);
    t.record(2, true, 5);
    expect(t.secondsLeft()).toBeNull();
  });
});

describe("timeLeftText", () => {
  it("rounds to what a listener needs, never false precision", () => {
    expect(timeLeftText(null)).toBe("");
    expect(timeLeftText(0)).toBe("");
    expect(timeLeftText(20)).toBe("Less than a minute left.");
    expect(timeLeftText(70)).toBe("About a minute left.");
    expect(timeLeftText(150)).toBe("About 3 minutes left.");
    expect(timeLeftText(14 * 60 + 10)).toBe("About 14 minutes left.");
    expect(timeLeftText(2 * 3600)).toBe("More than an hour left.");
  });
});
