import { describe, expect, it } from "vitest";
import { loadingCopy } from "./loading";

describe("loadingCopy: what the loading screen says at each stage", () => {
  it("the voice model: a download percent when known, else an open-ended wait", () => {
    expect(loadingCopy({ kind: "model", percent: 42.4 })).toEqual({
      label: "Voice model",
      title: "Warming up the voice",
      detail: "Downloading 42%. This happens once; after that it lives on your phone.",
      percent: 42,
    });
    const starting = loadingCopy({ kind: "model" });
    expect(starting.percent).toBeNull();
    expect(starting.detail).toBe("Getting the voice ready.");
    expect(loadingCopy({ kind: "model", percent: 140 }).percent).toBe(100);
    expect(loadingCopy({ kind: "model", percent: -3 }).percent).toBe(0);
    expect(loadingCopy({ kind: "model", percent: Number.NaN }).percent).toBeNull();
  });

  it("a first question while the listening model still downloads: its percent, said honestly", () => {
    expect(loadingCopy({ kind: "answer", step: "transcribing", percent: 37.6 })).toEqual({
      label: "Your question",
      title: "Getting ready to listen",
      detail: "Downloading the listening model, 38%. This happens once; after that it lives on your phone.",
      percent: 38,
    });
    // Once the model is in, or with no number yet, it is the usual open-ended step.
    expect(loadingCopy({ kind: "answer", step: "transcribing" })).toEqual({
      label: "Your question",
      title: "Catching that",
      detail: "Turning your question into text.",
      percent: null,
    });
    // Only transcribing waits on that download; the other steps never show a percent.
    expect(loadingCopy({ kind: "answer", step: "searching", percent: 50 }).percent).toBeNull();
  });

  it("the briefing's audio adds the time left once there is an estimate (polish iteration 6)", () => {
    expect(loadingCopy({ kind: "audio", done: 3, total: 12, secondsLeft: 150 }).detail).toBe(
      "3 of 12 sentences ready. About 3 minutes left.",
    );
    expect(loadingCopy({ kind: "audio", done: 3, total: 12, secondsLeft: null }).detail).toBe("3 of 12 sentences ready.");
  });

  it("the briefing's audio: sentences done of total, as a percent", () => {
    expect(loadingCopy({ kind: "audio", done: 3, total: 12 })).toEqual({
      label: "Audio",
      title: "Recording your briefing",
      detail: "3 of 12 sentences ready.",
      percent: 25,
    });
    expect(loadingCopy({ kind: "audio", done: 1, total: 1 }).detail).toBe("1 of 1 sentence ready.");
    expect(loadingCopy({ kind: "audio", done: 0, total: 0 }).percent).toBeNull();
  });

  it("a question: each step of finding the answer, with no made-up percent", () => {
    expect(loadingCopy({ kind: "answer", step: "transcribing" })).toEqual({
      label: "Your question",
      title: "Catching that",
      detail: "Turning your question into text.",
      percent: null,
    });
    expect(loadingCopy({ kind: "answer", step: "searching" })).toMatchObject({ title: "Looking that up", percent: null });
    expect(loadingCopy({ kind: "answer", step: "speaking" })).toMatchObject({ title: "Getting the answer ready", percent: null });
  });
});
