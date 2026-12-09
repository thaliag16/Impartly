// Run 42: the latency harness for GOAL.md Phase 3, "median time from end of question to
// first answer audio < 5 s over 20 test questions". These tests drive it with fake clocks
// and fake steps; the real measurement is tests/speech/answer-latency.models.ts.
import { describe, expect, it } from "vitest";
import { END_OF_SPEECH } from "../speech/end-of-speech";
import { LATENCY_QUESTIONS } from "./latency-questions";
import { LATENCY_TARGET_MS, formatLatency, measureAnswerLatency, summarizeLatency, type LatencyRow } from "./latency";

/** A clock the fake steps move forward. */
function fakeClock() {
  let t = 0;
  return { now: () => t, wait: async (ms: number) => void (t += ms) };
}

describe("LATENCY_QUESTIONS", () => {
  it("has 20 distinct questions, each about one of the invented newsletters, some needing the web", () => {
    expect(LATENCY_QUESTIONS).toHaveLength(20);
    expect(new Set(LATENCY_QUESTIONS.map((q) => q.id)).size).toBe(20);
    expect(new Set(LATENCY_QUESTIONS.map((q) => q.text)).size).toBe(20);
    for (const q of LATENCY_QUESTIONS) {
      expect(q.text.length).toBeGreaterThan(10);
      expect(q.text.length).toBeLessThanOrEqual(500);
      expect(q.context.summary.length).toBeGreaterThan(20);
    }
    const kinds = new Set(LATENCY_QUESTIONS.map((q) => q.kind));
    expect(kinds).toEqual(new Set(["newsletter", "web"]));
  });
});

describe("measureAnswerLatency", () => {
  it("times end of recording to first answer audio: quiet window, end cue, transcription, first sentence, its render", async () => {
    const clock = fakeClock();
    const row = await measureAnswerLatency({
      question: LATENCY_QUESTIONS[0],
      endCueMs: 300,
      now: clock.now,
      transcribe: async () => {
        await clock.wait(400);
        return "heard question";
      },
      answer: async (text, { onText }) => {
        expect(text).toBe("heard question");
        await clock.wait(1000);
        onText("First sentence");
        await clock.wait(200);
        onText(" ends here. Second");
        await clock.wait(500);
        onText(" sentence.");
        return { text: "First sentence ends here. Second sentence.", sources: [{ kind: "newsletter", title: "The Invented Ledger" }], searches: 1 };
      },
      render: async (sentence) => {
        expect(sentence).toBe("First sentence ends here.");
        await clock.wait(700);
      },
    });
    expect(row).toMatchObject({
      id: LATENCY_QUESTIONS[0].id,
      heard: "heard question",
      quietMs: END_OF_SPEECH.silenceMs,
      endCueMs: 300,
      transcribeMs: 400,
      firstSentenceMs: 1200,
      renderMs: 700,
      totalMs: END_OF_SPEECH.silenceMs + 300 + 400 + 1200 + 700,
      searches: 1,
      sources: 1,
      error: null,
    });
  });

  it("counts a one-sentence answer from when the stream ends, and records a failure instead of throwing", async () => {
    const clock = fakeClock();
    const short = await measureAnswerLatency({
      question: LATENCY_QUESTIONS[1],
      endCueMs: 0,
      now: clock.now,
      transcribe: async () => "q",
      answer: async (_text, { onText }) => {
        await clock.wait(900);
        onText("No full stop");
        return { text: "No full stop", sources: [], searches: 0 };
      },
      render: async () => void (await clock.wait(100)),
    });
    expect(short.firstSentenceMs).toBe(900);
    expect(short.renderMs).toBe(100);

    const failed = await measureAnswerLatency({
      question: LATENCY_QUESTIONS[2],
      endCueMs: 0,
      now: clock.now,
      transcribe: async () => "q",
      answer: async () => {
        throw new Error("search limit");
      },
      render: async () => undefined,
    });
    expect(failed.totalMs).toBeNull();
    expect(failed.error).toBe("search limit");
  });
});

describe("measureAnswerLatency with a long first sentence", () => {
  it("times the short opening piece the player speaks first, not the whole sentence", async () => {
    const clock = fakeClock();
    const rendered: string[] = [];
    const row = await measureAnswerLatency({
      question: LATENCY_QUESTIONS[3],
      endCueMs: 0,
      now: clock.now,
      transcribe: async () => "q",
      answer: async (_text, { onText }) => {
        await clock.wait(300);
        onText("Larkspur Robotics raised 40 million dollars in a round ");
        await clock.wait(400);
        onText("led by Fernhill Capital.");
        return { text: "", sources: [{ kind: "newsletter", title: "The Invented Ledger" }], searches: 0 };
      },
      render: async (sentence) => void rendered.push(sentence),
    });
    expect(rendered).toEqual(["Larkspur Robotics raised 40 million dollars"]);
    expect(row.firstSentenceMs).toBe(300);
  });
});

describe("summarizeLatency", () => {
  const row = (totalMs: number | null, searches = 0, sources = 1): LatencyRow => ({
    id: String(totalMs),
    heard: "",
    quietMs: 600,
    endCueMs: 0,
    transcribeMs: 0,
    firstSentenceMs: 0,
    renderMs: 0,
    totalMs,
    searches,
    sources,
    error: totalMs === null ? "failed" : null,
  });

  it("passes only with every question answered, median under 5 s, no search over the cap and every answer cited", () => {
    const fast = Array.from({ length: 20 }, (_, i) => row(3000 + i * 100));
    expect(summarizeLatency(fast, { searchCap: 2 })).toMatchObject({ count: 20, failed: 0, medianMs: 3950, maxMs: 4900, pass: true });
    expect(LATENCY_TARGET_MS).toBe(5000);

    const slow = Array.from({ length: 20 }, (_, i) => row(4500 + i * 100));
    expect(summarizeLatency(slow, { searchCap: 2 }).pass).toBe(false);
    expect(summarizeLatency(fast.slice(0, 19), { searchCap: 2 }).pass).toBe(false);
    expect(summarizeLatency([...fast.slice(0, 19), row(null)], { searchCap: 2 })).toMatchObject({ failed: 1, pass: false });
    expect(summarizeLatency([...fast.slice(0, 19), row(3000, 3)], { searchCap: 2 }).pass).toBe(false);
    expect(summarizeLatency([...fast.slice(0, 19), row(3000, 0, 0)], { searchCap: 2 }).pass).toBe(false);
  });

  it("formats a table a person can read in the CI log", () => {
    const text = formatLatency([row(3000), row(null)], summarizeLatency([row(3000), row(null)], { searchCap: 2 }));
    expect(text).toContain("3000");
    expect(text).toContain("failed");
    expect(text).toMatch(/median/i);
  });
});
