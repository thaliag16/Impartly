// Recording one spoken question in the browser: the glue between the mic stream, an
// audio processor and the end-of-speech detector, with fakes for the Web Audio parts.
import { describe, expect, it } from "vitest";
import { recordQuestion, type RecorderAudio } from "./question-recorder";

function fakeAudio(chunks: Float32Array[], rate = 16_000) {
  const log: string[] = [];
  let onChunk: ((samples: Float32Array) => void) | null = null;
  const audio: RecorderAudio = {
    sampleRate: rate,
    start(cb) {
      log.push("start");
      onChunk = cb;
      queueMicrotask(async () => {
        for (const c of chunks) {
          if (!onChunk) return;
          onChunk(c);
          await Promise.resolve();
        }
      });
    },
    async stop() {
      log.push("stop");
      onChunk = null;
    },
  };
  return { audio, log };
}

const tone = (n: number) => Float32Array.from({ length: n }, (_, i) => 0.2 * Math.sin(i / 5));
const quiet = (n: number) => new Float32Array(n);

describe("recordQuestion", () => {
  it("records until the speaker goes quiet, then stops the audio and returns the clip", async () => {
    const chunks = [...Array(50)].map(() => tone(1600)).concat([...Array(20)].map(() => quiet(1600)));
    const { audio, log } = fakeAudio(chunks);
    const result = await recordQuestion(audio);
    expect(result.reason).toBe("done");
    expect(result.sampleRate).toBe(16_000);
    // 5 s of speech plus about 0.6 s of trailing silence, nothing after the stop.
    expect(result.samples.length).toBeGreaterThanOrEqual(50 * 1600);
    expect(result.samples.length).toBeLessThan(50 * 1600 + 8 * 1600);
    expect(result.samples[0]).toBe(chunks[0][0]);
    expect(log).toEqual(["start", "stop"]);
  });

  it("reports no speech when nobody talks, and still stops the audio", async () => {
    const { audio, log } = fakeAudio([...Array(80)].map(() => quiet(1600)));
    const result = await recordQuestion(audio);
    expect(result.reason).toBe("no_speech");
    expect(log).toEqual(["start", "stop"]);
  });

  it("stops at once when cancelled", async () => {
    const { audio, log } = fakeAudio([...Array(80)].map(() => tone(1600)));
    const abort = new AbortController();
    const pending = recordQuestion(audio, { signal: abort.signal });
    abort.abort();
    const result = await pending;
    expect(result.reason).toBe("cancelled");
    expect(log).toEqual(["start", "stop"]);
  });
});
