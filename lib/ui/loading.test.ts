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
