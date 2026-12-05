// When to stop listening to a spoken question: after the speaker goes quiet, with caps
// for no speech at all and for a question that runs long. Pure energy maths, no model.
import { describe, expect, it } from "vitest";
import { createEndOfSpeech, END_OF_SPEECH } from "./end-of-speech";

const RATE = 16_000;
const FRAME = 320; // 20 ms

/** Frames of a tone (speech stand-in) or near-silence (room noise). */
function frames(kind: "speech" | "quiet" | "click", ms: number): Float32Array[] {
  const out: Float32Array[] = [];
  let t = 0;
  for (let i = 0; i < ms / 20; i++) {
    const f = new Float32Array(FRAME);
    for (let j = 0; j < FRAME; j++, t++) {
      const noise = (((t * 7919) % 1000) / 1000 - 0.5) * 0.004;
      f[j] = kind === "speech" ? 0.2 * Math.sin((2 * Math.PI * 220 * t) / RATE) + noise : noise;
    }
    if (kind === "click") f[0] = 0.9;
    out.push(f);
  }
  return out;
}

function run(parts: [kind: "speech" | "quiet" | "click", ms: number][], options = {}) {
  const detector = createEndOfSpeech(options);
  let elapsed = 0;
  for (const [kind, ms] of parts) {
    for (const f of frames(kind, ms)) {
      elapsed += 20;
      const state = detector.push(f, RATE);
      if (state !== "listening") return { state, elapsed };
    }
  }
  return { state: "listening" as const, elapsed };
}

describe("createEndOfSpeech", () => {
  it("stops about 0.6 s after the speaker goes quiet", () => {
    const r = run([["quiet", 300], ["speech", 1500], ["quiet", 2000]]);
    expect(r.state).toBe("done");
    expect(r.elapsed).toBeGreaterThanOrEqual(300 + 1500 + END_OF_SPEECH.silenceMs);
    expect(r.elapsed).toBeLessThanOrEqual(300 + 1500 + END_OF_SPEECH.silenceMs + 60);
  });

  it("keeps listening through a pause shorter than the silence window", () => {
    const r = run([["speech", 800], ["quiet", 400], ["speech", 800], ["quiet", 2000]]);
    expect(r.state).toBe("done");
    expect(r.elapsed).toBeGreaterThanOrEqual(800 + 400 + 800 + END_OF_SPEECH.silenceMs);
  });

  it("gives up when nobody speaks", () => {
    const r = run([["quiet", 10_000]]);
    expect(r.state).toBe("no_speech");
    expect(r.elapsed).toBe(END_OF_SPEECH.noSpeechMs);
  });

  it("does not take a click for speech", () => {
    const r = run([["click", 10_000]]);
    expect(r.state).toBe("no_speech");
  });

  it("stops a question that runs past the cap", () => {
    const r = run([["speech", 20_000]]);
    expect(r.state).toBe("max");
    expect(r.elapsed).toBe(END_OF_SPEECH.maxMs);
  });

  it("works in a noisy room: speech well above the noise still ends on its silence", () => {
    const loud = (ms: number): ["speech" | "quiet", number][] => [["quiet", ms]];
    const r = run([...loud(500), ["speech", 1000], ["quiet", 1500]], { silenceMs: 600 });
    expect(r.state).toBe("done");
  });

  it("takes any frame size and sample rate", () => {
    const detector = createEndOfSpeech();
    const rate = 48_000;
    let state = "listening";
    let ms = 0;
    for (let i = 0; i < 400 && state === "listening"; i++) {
      const f = new Float32Array(2048);
      const speaking = ms < 1000;
      for (let j = 0; j < f.length; j++) f[j] = speaking ? 0.2 * Math.sin(j / 10) : 0;
      ms += (2048 / rate) * 1000;
      state = detector.push(f, rate);
    }
    expect(state).toBe("done");
    expect(ms).toBeGreaterThanOrEqual(1000 + END_OF_SPEECH.silenceMs);
    expect(ms).toBeLessThan(1000 + END_OF_SPEECH.silenceMs + 100);
  });
});
