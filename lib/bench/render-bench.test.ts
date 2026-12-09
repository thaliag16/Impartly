import { describe, expect, it } from "vitest";
import { BENCH_TOLERANCE, calibrated, compareToBaseline, median, parseDoneLine, parseBaseline, summarize } from "./render-bench";

describe("parseDoneLine", () => {
  it("reads the audio and render seconds from /spike/voice's DONE line", () => {
    const line = "  12.3s  DONE: 57.4s of audio in 93.4s = 0.61x real time (above 1 is faster than listening)";
    expect(parseDoneLine(line)).toEqual({ audioSeconds: 57.4, renderSeconds: 93.4 });
  });

  it("finds every DONE line in a whole log, in order", () => {
    const log = ["0.0s PATH: wasm-4", "9.0s DONE: 57.4s of audio in 30.0s = 1.91x real time", "x", "20.0s DONE: 57.4s of audio in 28.0s = 2.05x real time"].join("\n");
    expect(parseDoneLine(log, "all")).toEqual([
      { audioSeconds: 57.4, renderSeconds: 30 },
      { audioSeconds: 57.4, renderSeconds: 28 },
    ]);
  });

  it("returns null or an empty list when there is no DONE line", () => {
    expect(parseDoneLine("FAILED (model): HTTP 503")).toBeNull();
    expect(parseDoneLine("", "all")).toEqual([]);
  });
});

describe("median and summarize", () => {
  it("takes the median of the passes' real-time factors (render seconds per audio second)", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(() => median([])).toThrow();
    const s = summarize([
      { audioSeconds: 50, renderSeconds: 25 },
      { audioSeconds: 50, renderSeconds: 20 },
      { audioSeconds: 50, renderSeconds: 30 },
    ]);
    expect(s.realTimeFactor).toBeCloseTo(0.5, 6); // render / audio: below 1 renders faster than listening
    expect(s.speed).toBeCloseTo(2, 6); // audio / render, as the page's "x real time"
    expect(s.passes).toBe(3);
  });
});

describe("compareToBaseline", () => {
  const baseline = { realTimeFactor: 0.5 };

  it("passes at the baseline, faster, and up to 20% slower", () => {
    expect(BENCH_TOLERANCE).toBe(0.2);
    expect(compareToBaseline(0.5, baseline)).toMatchObject({ ok: true });
    expect(compareToBaseline(0.4, baseline)).toMatchObject({ ok: true });
    expect(compareToBaseline(0.6, baseline)).toMatchObject({ ok: true });
  });

  it("fails when more than 20% slower than the baseline, and says by how much", () => {
    const out = compareToBaseline(0.61, baseline);
    expect(out.ok).toBe(false);
    expect(out.change).toBeCloseTo(0.22, 6);
    expect(out.message).toMatch(/22% slower/);
  });

  it("fails without a recorded baseline, printing the value to record", () => {
    const out = compareToBaseline(0.5, null);
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/no baseline/i);
  });
});

describe("parseBaseline", () => {
  it("accepts a recorded baseline and refuses a malformed one", () => {
    expect(parseBaseline({ realTimeFactor: 0.5, recordedFrom: "run 1" })).toMatchObject({ realTimeFactor: 0.5 });
    expect(parseBaseline({ realTimeFactor: null })).toBeNull();
    expect(parseBaseline({})).toBeNull();
    expect(() => parseBaseline({ realTimeFactor: -1 })).toThrow();
    expect(() => parseBaseline({ realTimeFactor: "0.5" })).toThrow();
  });
});

describe("calibration (the runner's own speed)", () => {
  it("divides the real-time factor by the same machine's calibration seconds", () => {
    expect(calibrated(2.0, 0.5)).toBeCloseTo(4, 9);
    expect(() => calibrated(2, 0)).toThrow();
    expect(() => calibrated(2, Number.NaN)).toThrow();
  });

  it("compares calibrated values when the baseline has one, so a slower runner alone does not fail", () => {
    // A runner 20% slower overall: raw factor and calibration both 20% higher.
    const baseline = { realTimeFactor: 1.737, calibratedRealTimeFactor: calibrated(1.737, 0.5) };
    const slowerRunner = compareToBaseline(2.084, baseline, BENCH_TOLERANCE, 0.6);
    expect(slowerRunner.ok).toBe(true);
    expect(slowerRunner.message).toMatch(/calibrated/);
    // The app itself 30% slower on the same runner speed: fails.
    const slowerApp = compareToBaseline(1.737 * 1.3, baseline, BENCH_TOLERANCE, 0.5);
    expect(slowerApp.ok).toBe(false);
    expect(slowerApp.change).toBeCloseTo(0.3, 6);
  });

  it("a calibrated baseline needs a calibration measurement", () => {
    const baseline = { realTimeFactor: 1.7, calibratedRealTimeFactor: 3.4 };
    expect(() => compareToBaseline(1.7, baseline)).toThrow(/calibration/);
  });

  it("parses a calibrated baseline", () => {
    expect(parseBaseline({ realTimeFactor: 1.7, calibratedRealTimeFactor: 3.4 })).toMatchObject({ calibratedRealTimeFactor: 3.4 });
    expect(() => parseBaseline({ realTimeFactor: 1.7, calibratedRealTimeFactor: -3 })).toThrow();
  });
});
