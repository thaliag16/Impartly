// Home's "Today's briefing" card (polish iteration 8, the Main mockup in GOAL.md 1a): how
// long the briefing runs and what is in it, worked out on the server before any audio
// exists. Kokoro speaks about 165 words a minute (tests/speech/kokoro.models.ts holds it
// within 25%), so the length is an estimate and the card says "About".
import { describe, expect, it } from "vitest";
import { assembleBriefing, type BriefingItem } from "./script";
import { briefingAtAGlance, WORDS_PER_MINUTE } from "./today";

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ") + ".";
const item = (id: string, feedId: string, source: string, summary: string): BriefingItem => ({
  id,
  feedId,
  source,
  subject: `${source} issue`,
  summary,
  partial: false,
  receivedAt: "2026-12-21T06:00:00Z",
});

describe("briefingAtAGlance", () => {
  const script = assembleBriefing([
    item("a", "f1", "The Invented Ledger", words(330)),
    item("b", "f2", "Harbor Notes", words(165)),
  ]);

  it("lists each newsletter in play order with its own length, at least a minute", () => {
    const glance = briefingAtAGlance(script, 1);
    expect(glance.newsletters.map((n) => n.title)).toEqual(script.sections.map((s) => s.title));
    expect(new Set(glance.newsletters.map((n) => n.title))).toEqual(new Set(["The Invented Ledger", "Harbor Notes"]));
    // Each section's words include its spoken transitions, so a little over 2 and 1 minutes.
    const minutes = Object.fromEntries(glance.newsletters.map((n) => [n.title, n.minutes]));
    expect(minutes).toEqual({ "The Invented Ledger": 2, "Harbor Notes": 1 });
    expect(glance.newsletters.every((n) => n.minutes >= 1)).toBe(true);
  });

  it("totals every sentence, intro and outro included, in whole minutes", () => {
    const total = script.sentences.reduce((sum, s) => sum + s.text.split(/\s+/).filter(Boolean).length, 0);
    expect(briefingAtAGlance(script, 1).minutes).toBe(Math.max(1, Math.round(total / WORDS_PER_MINUTE)));
    expect(briefingAtAGlance(script, 1).minutes).toBe(3);
  });

  it("a faster speed makes it shorter", () => {
    expect(briefingAtAGlance(script, 1.5).minutes).toBe(2);
    expect(briefingAtAGlance(script, 0.5).minutes).toBe(6);
  });

  it("an empty briefing (only the spoken intro and outro) is zero minutes and no newsletters", () => {
    expect(briefingAtAGlance(assembleBriefing([]), 1)).toEqual({ minutes: 0, newsletters: [] });
  });
});
