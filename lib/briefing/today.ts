// Today's briefing at a glance, for Home's card (polish iteration 8; the Main mockup in
// GOAL.md 1a): how long it runs and which newsletters are in it, worked out on the server
// from the script before any audio exists. An estimate, so Home says "About".
// Pure, so it is unit tested (today.test.ts).
import type { BriefingScript } from "./script";

/** Kokoro's speaking rate at 1x (tests/speech/kokoro.models.ts holds it within 25%). */
export const WORDS_PER_MINUTE = 165;

export interface BriefingGlance {
  /** Whole minutes at the listener's speed; 0 only for a briefing with no newsletter in it. */
  minutes: number;
  /** Each newsletter in play order, with at least a minute each. */
  newsletters: { title: string; minutes: number }[];
}

const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

export function briefingAtAGlance(script: BriefingScript, speed: number): BriefingGlance {
  const rate = WORDS_PER_MINUTE * (Number.isFinite(speed) && speed > 0 ? speed : 1);
  const perSection = new Array<number>(script.sections.length).fill(0);
  let total = 0;
  for (const sentence of script.sentences) {
    const n = wordCount(sentence.text);
    total += n;
    if (sentence.section !== null && sentence.section < perSection.length) perSection[sentence.section] += n;
  }
  // An empty briefing still has a spoken intro and outro; with no newsletter there is nothing to play.
  if (total === 0 || script.sections.length === 0) return { minutes: 0, newsletters: [] };
  return {
    minutes: Math.max(1, Math.round(total / rate)),
    newsletters: script.sections.map((section, i) => ({ title: section.title, minutes: Math.max(1, Math.round(perSection[i] / rate)) })),
  };
}

/** "Ready 7:00 AM" for today's briefing, "Ready Sun 7:00 AM" for an earlier day's, in the
 *  listener's zone (the mockup's "READY 7:00"); null when the time or zone can't be read. */
export function readyLabel(deliveryAt: string, timezone: string, now: Date): string | null {
  const at = new Date(deliveryAt);
  if (Number.isNaN(at.getTime())) return null;
  try {
    const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
    // Some ICU versions put a narrow no-break space before AM/PM; keep one plain space.
    const time = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit", hour12: true })
      .format(at)
      .replace(/\s+/g, " ");
    if (day(at) === day(now)) return `Ready ${time}`;
    const weekday = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short" }).format(at);
    return `Ready ${weekday} ${time}`;
  } catch {
    return null; // an unknown zone
  }
}
