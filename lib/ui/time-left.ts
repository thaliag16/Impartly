// How long the briefing still needs to render, for the loading screen (polish iteration 6).
// The first listen of the day renders every sentence on the phone before Play appears
// (about 16 minutes for a 10-minute briefing on an iPhone; DECISIONS_NEEDED.md), so the
// screen says roughly how long is left instead of only "12 of 80 sentences".
//
// Honest by construction:
//   * the rate is characters per second of real rendering, so long sentences left count for
//     more than short ones;
//   * cached sentences come back at once, so they count as done but never as rendering speed;
//   * the first render carries the model's warm-up, so timing starts when it finishes;
//   * no estimate until three sentences have really rendered (two timed) over at least 2 s:
//     renders in flight can finish in a bunch, milliseconds apart.
// Pure, so it is unit tested (time-left.test.ts).

export interface TimeLeft {
  /** Sentence `index` finished: `rendered` false when it came from the cache. `now` in ms. */
  record(index: number, rendered: boolean, now: number): void;
  /** Seconds of rendering left, or null when there is no honest estimate yet. */
  secondsLeft(): number | null;
}

const MIN_RENDERED = 3;
/** Renders in flight can finish together, milliseconds apart; that says nothing about speed. */
const MIN_TIMED_SECONDS = 2;

export function createTimeLeft(lengths: readonly number[]): TimeLeft {
  const done = new Set<number>();
  let charsLeft = lengths.reduce((sum, n) => sum + Math.max(0, n), 0);
  let rendered = 0;
  let firstAt = 0;
  let lastAt = 0;
  let timedChars = 0;

  return {
    record(index, wasRendered, now) {
      if (!Number.isInteger(index) || index < 0 || index >= lengths.length || done.has(index)) return;
      done.add(index);
      const chars = Math.max(0, lengths[index]);
      charsLeft -= chars;
      if (!wasRendered) return;
      rendered++;
      if (rendered === 1) firstAt = now;
      else timedChars += chars;
      lastAt = now;
    },
    secondsLeft() {
      if (charsLeft <= 0) return 0;
      const elapsed = (lastAt - firstAt) / 1000;
      if (rendered < MIN_RENDERED || elapsed < MIN_TIMED_SECONDS || timedChars <= 0) return null;
      return charsLeft / (timedChars / elapsed);
    },
  };
}

/** The estimate in words a listener can use: whole minutes, never seconds. */
export function timeLeftText(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return "";
  if (seconds < 45) return "Less than a minute left.";
  if (seconds < 90) return "About a minute left.";
  if (seconds >= 3600) return "More than an hour left.";
  return `About ${Math.round(seconds / 60)} minutes left.`;
}
