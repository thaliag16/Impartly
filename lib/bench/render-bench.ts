// The render speed benchmark's arithmetic (`npm run bench:render`, bench/render.bench.ts).
//
// The benchmark renders /spike/voice's fixed sample briefing (about 57 seconds of audio, the
// same text as Thalia's iPhone measurements) with the real pinned 8-bit Kokoro model in
// headless Chromium, several times after a warm-up pass, and takes the median.
//
// Two ways to say the same speed, both reported:
//   * real-time factor = render seconds / audio seconds (the render budget's measure,
//     lib/briefing/render-budget.ts): below 1 renders faster than listening;
//   * speed = audio seconds / render seconds (the page's "x real time"): above 1 is faster.
// The check fails when the real-time factor is more than 20% above the recorded baseline
// (scripts/bench-render-baseline.json), or when no baseline is recorded yet.
//
// Calibration: GitHub's runners are not all the same machine. Two runs of the same commit
// measured 1.737 and 2.084 (20% apart) while the passes inside each run agreed within 1%.
// So the benchmark also times a fixed CPU workload in the same browser (calibration
// seconds), and the gate compares real-time factor / calibration seconds when the baseline
// records it. A slower runner then slows both alike; a slower app slows only the render.

export const BENCH_TOLERANCE = 0.2;

export interface BenchPass {
  audioSeconds: number;
  renderSeconds: number;
}

export interface BenchBaseline {
  realTimeFactor: number;
  /** realTimeFactor / calibration seconds, on the run that recorded it. */
  calibratedRealTimeFactor?: number;
  recordedFrom?: string;
}

/** The real-time factor divided by the same machine's calibration time. */
export function calibrated(realTimeFactor: number, calibrationSeconds: number): number {
  if (!(Number.isFinite(calibrationSeconds) && calibrationSeconds > 0)) throw new Error("Calibration seconds must be a positive number");
  return realTimeFactor / calibrationSeconds;
}

const DONE = /DONE: ([\d.]+)s of audio in ([\d.]+)s/g;

/** The DONE line(s) /spike/voice logs after a render: the first, or with "all" every one. */
export function parseDoneLine(text: string): BenchPass | null;
export function parseDoneLine(text: string, which: "all"): BenchPass[];
export function parseDoneLine(text: string, which?: "all"): BenchPass | null | BenchPass[] {
  const passes = [...text.matchAll(DONE)].map((m) => ({ audioSeconds: Number(m[1]), renderSeconds: Number(m[2]) }));
  if (which === "all") return passes;
  return passes[0] ?? null;
}

export function median(values: number[]): number {
  if (!values.length) throw new Error("No values");
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function summarize(passes: BenchPass[]): { realTimeFactor: number; speed: number; passes: number; audioSeconds: number } {
  const factors = passes.map((p) => p.renderSeconds / p.audioSeconds);
  const realTimeFactor = median(factors);
  return { realTimeFactor, speed: 1 / realTimeFactor, passes: passes.length, audioSeconds: median(passes.map((p) => p.audioSeconds)) };
}

export function compareToBaseline(
  realTimeFactor: number,
  baseline: BenchBaseline | null,
  tolerance = BENCH_TOLERANCE,
  calibrationSeconds?: number,
): { ok: boolean; change: number | null; message: string } {
  const measured = `real-time factor ${realTimeFactor.toFixed(3)} (${(1 / realTimeFactor).toFixed(2)}x real time)`;
  const cal = calibrationSeconds === undefined ? null : calibrated(realTimeFactor, calibrationSeconds);
  if (!baseline) {
    return {
      ok: false,
      change: null,
      message: `No baseline recorded. Measured ${measured}${cal === null ? "" : `, calibrated ${cal.toFixed(3)}`}. Record it in scripts/bench-render-baseline.json after review.`,
    };
  }
  let change: number;
  let what: string;
  if (baseline.calibratedRealTimeFactor !== undefined) {
    if (cal === null) throw new Error("This baseline is calibrated: pass the run's calibration seconds");
    change = cal / baseline.calibratedRealTimeFactor - 1;
    what = `${measured}, calibrated ${cal.toFixed(3)}; calibrated baseline ${baseline.calibratedRealTimeFactor.toFixed(3)} (raw ${baseline.realTimeFactor.toFixed(3)})`;
  } else {
    change = realTimeFactor / baseline.realTimeFactor - 1;
    what = `${measured}; baseline ${baseline.realTimeFactor.toFixed(3)}`;
  }
  const pct = `${Math.round(Math.abs(change) * 100)}% ${change > 0 ? "slower" : "faster"}`;
  // A hair of float noise must not fail an exact 20%.
  const ok = change <= tolerance + 1e-9;
  return { ok, change, message: `${what}: ${pct}${ok ? "" : `, over the ${Math.round(tolerance * 100)}% limit`}.` };
}

/** The recorded baseline, or null when none is recorded yet. Throws on a malformed one. */
export function parseBaseline(value: unknown): BenchBaseline | null {
  if (typeof value !== "object" || value === null) throw new Error("Baseline must be an object");
  const v = (value as Record<string, unknown>).realTimeFactor;
  if (v === undefined || v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new Error("Baseline realTimeFactor must be a positive number");
  const record = value as Record<string, unknown>;
  const c = record.calibratedRealTimeFactor;
  if (c !== undefined && c !== null && (typeof c !== "number" || !Number.isFinite(c) || c <= 0)) {
    throw new Error("Baseline calibratedRealTimeFactor must be a positive number");
  }
  const recordedFrom = record.recordedFrom;
  return {
    realTimeFactor: v,
    ...(typeof c === "number" ? { calibratedRealTimeFactor: c } : {}),
    ...(typeof recordedFrom === "string" ? { recordedFrom } : {}),
  };
}
