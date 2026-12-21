import { describe, expect, it } from "vitest";
import { createFakeRenderer, FAKE_SAMPLE_RATE, fakeToneHz } from "./fake-renderer";
import { encodeWav, loadClips, MissingClipsError } from "./queue";
import { assembleBriefing, type BriefingItem } from "./script";
import {
  cacheApiClipStore,
  clipKey,
  memoryClipStore,
  prepareClips,
  RENDER_LOOKAHEAD,
  pruneClips,
  renderAhead,
  scriptClipKeys,
  type AudioClip,
  type RenderSentence,
} from "./render-ahead";

const subtle = globalThis.crypto.subtle;

const ITEMS: BriefingItem[] = [
  {
    id: "n1",
    feedId: "11111111-1111-4111-8111-111111111111",
    source: "The Invented Ledger",
    subject: "Larkspur Robotics raises a Series B",
    summary: "Larkspur Robotics raised $40 million. The round was led by Fernhill Capital.",
    partial: false,
    receivedAt: "2026-11-24T06:00:00Z",
  },
];
const script = assembleBriefing(ITEMS);

/** A fake renderer: 0.1 s of audio per character at 1x, render takes 0.01 s per char. */
function fakeRenderer() {
  const calls: { text: string; voice: string; speed: number }[] = [];
  const render: RenderSentence = async (text, voice, speed) => {
    calls.push({ text, voice, speed });
    const sampleRate = 24_000;
    return {
      clip: { sampleRate, samples: new Float32Array(Math.round((text.length * 0.1 * sampleRate) / speed)) },
      seconds: text.length * 0.01,
    };
  };
  return { render, calls };
}

describe("clipKey", () => {
  it("depends on the text, voice and speed, and holds no text", async () => {
    const a = await clipKey(subtle, "Hello there.", "af_heart", 1);
    expect(a).toMatch(/^kokoro-v2\/af_heart\/1\.00\/[0-9a-f]{64}$/);
    expect(a).not.toContain("Hello");
    expect(await clipKey(subtle, "Hello there.", "af_heart", 1)).toBe(a);
    expect(await clipKey(subtle, "Hello there!", "af_heart", 1)).not.toBe(a);
    expect(await clipKey(subtle, "Hello there.", "bm_daniel", 1)).not.toBe(a);
    expect(await clipKey(subtle, "Hello there.", "af_heart", 1.25)).not.toBe(a);
  });
});

describe("renderAhead", () => {
  it("renders every sentence in play order and stores each clip", async () => {
    const store = memoryClipStore();
    const { render, calls } = fakeRenderer();
    const report = await renderAhead(script, { voice: "af_heart", speed: 1, store, render, subtle });
    expect(calls.map((c) => c.text)).toEqual(script.sentences.map((s) => s.text));
    expect(report).toMatchObject({ sentences: script.sentences.length, rendered: script.sentences.length, cached: 0 });
    for (const s of script.sentences) {
      expect(await store.get(await clipKey(subtle, s.text, "af_heart", 1))).toBeDefined();
    }
  });

  it("reports render cost: device seconds, audio seconds and their ratio", async () => {
    const { render } = fakeRenderer();
    const report = await renderAhead(script, { voice: "af_heart", speed: 1, store: memoryClipStore(), render, subtle });
    const chars = script.sentences.reduce((n, s) => n + s.text.length, 0);
    expect(report.renderSeconds).toBeCloseTo(chars * 0.01, 6);
    expect(report.audioSeconds).toBeCloseTo(chars * 0.1, 3);
    expect(report.realTimeFactor).toBeCloseTo(0.1, 3);
    expect(report.renderedAudioSeconds).toBeCloseTo(chars * 0.1, 3);
    expect(report.characters).toBe(chars);
  });

  it("reports the newly rendered audio apart from the cached audio (for the render cost log)", async () => {
    const store = memoryClipStore();
    const half = { ...script, sentences: script.sentences.slice(0, 2) };
    await renderAhead(half, { voice: "af_heart", speed: 1, store, render: fakeRenderer().render, subtle });
    const report = await renderAhead(script, { voice: "af_heart", speed: 1, store, render: fakeRenderer().render, subtle });
    const cachedChars = half.sentences.reduce((n, s) => n + s.text.length, 0);
    const allChars = script.sentences.reduce((n, s) => n + s.text.length, 0);
    expect(report).toMatchObject({ rendered: script.sentences.length - 2, cached: 2 });
    expect(report.audioSeconds).toBeCloseTo(allChars * 0.1, 3);
    expect(report.renderedAudioSeconds).toBeCloseTo((allChars - cachedChars) * 0.1, 3);
    expect(report.renderedAudioSeconds).toBeLessThanOrEqual(report.audioSeconds);
  });

  it("renders only what is missing on a second run, and again for another voice or speed", async () => {
    const store = memoryClipStore();
    const first = fakeRenderer();
    await renderAhead(script, { voice: "af_heart", speed: 1, store, render: first.render, subtle });

    const second = fakeRenderer();
    const again = await renderAhead(script, { voice: "af_heart", speed: 1, store, render: second.render, subtle });
    expect(second.calls).toEqual([]);
    expect(again).toMatchObject({ rendered: 0, cached: script.sentences.length, renderSeconds: 0, renderedAudioSeconds: 0 });

    const other = fakeRenderer();
    await renderAhead(script, { voice: "bm_daniel", speed: 1.25, store, render: other.render, subtle });
    expect(other.calls).toHaveLength(script.sentences.length);
    expect(other.calls.every((c) => c.voice === "bm_daniel" && c.speed === 1.25)).toBe(true);
  });

  it("reports progress after each sentence", async () => {
    const { render } = fakeRenderer();
    const seen: [number, number][] = [];
    await renderAhead(script, {
      voice: "af_heart",
      speed: 1,
      store: memoryClipStore(),
      render,
      subtle,
      onProgress: (done, total) => seen.push([done, total]),
    });
    expect(seen.at(-1)).toEqual([script.sentences.length, script.sentences.length]);
    expect(seen.map(([d]) => d)).toEqual(script.sentences.map((_, i) => i + 1));
  });

  it("says which sentence finished and whether it was rendered or cached (polish iteration 6: the time-left estimate)", async () => {
    const store = memoryClipStore();
    // Render the first two sentences only, so the next run finds them cached.
    const firstTwo = { ...script, sentences: script.sentences.slice(0, 2) };
    await renderAhead(firstTwo, { voice: "af_heart", speed: 1, store, render: fakeRenderer().render, subtle });
    const seen: { index: number; rendered: boolean }[] = [];
    await renderAhead(script, {
      voice: "af_heart",
      speed: 1,
      store,
      render: fakeRenderer().render,
      subtle,
      onProgress: (_done, _total, finished) => seen.push(finished),
    });
    expect(seen.map((f) => f.index).sort((a, b) => a - b)).toEqual(script.sentences.map((_, i) => i));
    expect(seen.filter((f) => !f.rendered).map((f) => f.index)).toEqual([0, 1]);
    expect(seen.filter((f) => f.rendered)).toHaveLength(script.sentences.length - 2);
  });

  it("stops when aborted, keeping the clips already rendered", async () => {
    const store = memoryClipStore();
    const controller = new AbortController();
    const { render, calls } = fakeRenderer();
    const stopAfterTwo: RenderSentence = async (...args) => {
      const out = await render(...args);
      if (calls.length === 2) controller.abort();
      return out;
    };
    await expect(
      renderAhead(script, { voice: "af_heart", speed: 1, store, render: stopAfterTwo, subtle, signal: controller.signal }),
    ).rejects.toThrow(/aborted/i);
    // Renders run ahead of the store (run 32), so up to RENDER_LOOKAHEAD were asked for; none after the abort.
    expect(calls.length).toBeLessThanOrEqual(RENDER_LOOKAHEAD);
    expect(await store.get(await clipKey(subtle, script.sentences[1].text, "af_heart", 1))).toBeDefined();
  });

  it("refuses a voice or speed outside the settings' limits", async () => {
    const { render } = fakeRenderer();
    const base = { store: memoryClipStore(), render, subtle };
    await expect(renderAhead(script, { ...base, voice: "af_bella" as never, speed: 1 })).rejects.toThrow(/voice/);
    await expect(renderAhead(script, { ...base, voice: "af_heart", speed: 3 })).rejects.toThrow(/speed/);
  });
});

describe("cacheApiClipStore", () => {
  it("round-trips a clip through Cache Storage as 16-bit samples with its sample rate (run 33)", async () => {
    const entries = new Map<string, Response>();
    const cache = {
      match: async (key: string) => entries.get(key)?.clone(),
      put: async (key: string, response: Response) => void entries.set(key, response),
    };
    const storage = { open: async () => cache } as unknown as CacheStorage;
    const store = cacheApiClipStore(storage, "impartly-briefing-audio-v1");
    const samples = Float32Array.from([0, 0.5, -0.25, 1, -1, 2, -2, Number.NaN, 0.123456]);
    const clip: AudioClip = { sampleRate: 24_000, samples };
    const key = "kokoro-v2/af_heart/1.00/" + "0".repeat(64);
    expect(await store.get(key)).toBeUndefined();
    await store.put(key, clip);
    // Keys are stored as same-origin-looking URLs, never with sentence text.
    expect([...entries.keys()][0]).toBe(`https://impartly.invalid/audio/${key}`);
    const stored = entries.get(`https://impartly.invalid/audio/${key}`)!;
    expect(stored.headers.get("x-sample-format")).toBe("s16");
    expect((await stored.clone().arrayBuffer()).byteLength).toBe(samples.length * 2); // half of float32
    const back = (await store.get(key))!;
    expect(back.sampleRate).toBe(24_000);
    // Lossless for what is played: the WAV written from the stored clip is byte for byte the same.
    expect(encodeWav([back], [0], samples.length, 24_000)).toEqual(encodeWav([clip], [0], samples.length, 24_000));
  });

  it("still reads a clip stored as float32 before run 33", async () => {
    const legacy = Float32Array.from([0, 0.5, -0.25]);
    const cache = {
      match: async () =>
        new Response(legacy.slice().buffer, { headers: { "x-sample-rate": "24000", "content-type": "application/octet-stream" } }),
    };
    const store = cacheApiClipStore({ open: async () => cache } as unknown as CacheStorage, "x");
    expect(await store.get("kokoro-v1/af_heart/1.00/" + "0".repeat(64))).toEqual({ sampleRate: 24_000, samples: legacy });
  });
});

describe("a voice or speed change (run 25)", () => {
  it("renders every sentence again, and the old clips are pruned so they can never be played", async () => {
    const store = memoryClipStore();
    const fake = createFakeRenderer();
    await renderAhead(script, { voice: "af_heart", speed: 1, store, render: fake.render, subtle });
    const before = fake.calls.length;
    await renderAhead(script, { voice: "bm_daniel", speed: 1.5, store, render: fake.render, subtle });
    // Nothing of the old voice and speed was reused.
    expect(fake.calls.slice(before)).toHaveLength(script.sentences.length);
    expect(fake.calls.slice(before).every((c) => c.voice === "bm_daniel" && c.speed === 1.5)).toBe(true);

    const keep = await scriptClipKeys(script, { voice: "bm_daniel", speed: 1.5, subtle });
    expect(keep.size).toBe(new Set(script.sentences.map((s) => s.text)).size);
    expect([...keep].every((k) => k.includes("/bm_daniel/1.50/"))).toBe(true);
    expect(await pruneClips(store, keep)).toBe(keep.size); // the af_heart 1.00 clips
    await expect(loadClips(script, { store, subtle, voice: "af_heart", speed: 1 })).rejects.toBeInstanceOf(MissingClipsError);
    const clips = await loadClips(script, { store, subtle, voice: "bm_daniel", speed: 1.5 });
    expect(clips[0].samples.length).toBe(fake.samplesFor(script.sentences[0].text, 1.5));
    expect(await pruneClips(store, keep)).toBe(0);
  });

  it("a store without keys or delete is left alone", async () => {
    const plain = { get: async () => undefined, put: async () => undefined };
    expect(await pruneClips(plain, new Set())).toBe(0);
  });

  it("the stand-in renderer's tone tells the voices apart (UI tests check which voice is playing)", async () => {
    const fake = createFakeRenderer();
    const crossings = (samples: Float32Array) => {
      let n = 0;
      for (let i = 1; i < samples.length; i++) if (samples[i - 1] < 0 !== samples[i] < 0) n++;
      return n;
    };
    for (const voice of ["af_heart", "bm_daniel"] as const) {
      const { clip } = await fake.render("A sentence of a fair length for the tone.", voice, 1);
      const hz = crossings(clip.samples) / 2 / (clip.samples.length / FAKE_SAMPLE_RATE);
      expect(hz).toBeCloseTo(fakeToneHz(voice), -1);
    }
    expect(fakeToneHz("af_heart")).not.toBe(fakeToneHz("bm_daniel"));
  });
});

describe("cacheApiClipStore pruning", () => {
  it("deletes only this store's clips that are not kept", async () => {
    const entries = new Map<string, Response>();
    const cache = {
      match: async (key: string) => entries.get(key)?.clone(),
      put: async (key: string, response: Response) => void entries.set(key, response),
      keys: async () => [...entries.keys()].map((url) => new Request(url)),
      delete: async (key: string | Request) => entries.delete(typeof key === "string" ? key : key.url),
    };
    const storage = { open: async () => cache } as unknown as CacheStorage;
    const store = cacheApiClipStore(storage, "impartly-briefing-audio-v1");
    const clip: AudioClip = { sampleRate: 24_000, samples: Float32Array.from([0, 0.5]) };
    const old = "kokoro-v2/af_heart/1.00/" + "0".repeat(64);
    const kept = "kokoro-v2/bm_daniel/1.50/" + "0".repeat(64);
    await store.put(old, clip);
    await store.put(kept, clip);
    entries.set("https://impartly.invalid/other/thing", new Response("x"));
    expect(await pruneClips(store, new Set([kept]))).toBe(1);
    expect(await store.get(old)).toBeUndefined();
    expect((await store.get(kept))?.samples[1]).toBeCloseTo(0.5, 4); // stored as 16-bit (run 33)
    expect(entries.has("https://impartly.invalid/other/thing")).toBe(true);
  });
});

describe("prepareClips: each clip hashed once and read once (run 31)", () => {
  /** Counts digests, so a test can see how often sentence keys are hashed. */
  function countingSubtle() {
    let digests = 0;
    const counted = {
      digest: (algorithm: AlgorithmIdentifier, data: BufferSource) => {
        digests++;
        return subtle.digest(algorithm, data);
      },
    } as unknown as SubtleCrypto;
    return { subtle: counted, digests: () => digests };
  }
  function countingStore() {
    const inner = memoryClipStore();
    const counts = { get: 0, put: 0 };
    const store = {
      ...inner,
      get: (key: string) => {
        counts.get++;
        return inner.get(key);
      },
      put: (key: string, clip: AudioClip) => {
        counts.put++;
        return inner.put(key, clip);
      },
    };
    return { store, counts };
  }

  it("a first render hashes each sentence once, reads nothing back, and returns the clips in play order", async () => {
    const { store, counts } = countingStore();
    const counter = countingSubtle();
    const fake = createFakeRenderer();
    const prepared = await prepareClips(script, { voice: "af_heart", speed: 1, store, render: fake.render, subtle: counter.subtle });
    const n = script.sentences.length;
    expect(counter.digests()).toBe(n);
    expect(counts.get).toBe(n); // the one cache check per sentence, nothing read back after
    expect(counts.put).toBe(n);
    expect(prepared.clips).toHaveLength(n);
    prepared.clips.forEach((clip, i) => expect(clip.samples.length).toBe(fake.samplesFor(script.sentences[i].text, 1)));
    expect(prepared.keys).toEqual(await scriptClipKeys(script, { voice: "af_heart", speed: 1, subtle }));
    expect(prepared.report.rendered).toBe(n);
  });

  it("a reload reads each stored clip exactly once and renders nothing", async () => {
    const { store, counts } = countingStore();
    const fake = createFakeRenderer();
    const options = { voice: "bm_daniel" as const, speed: 1.25, store, render: fake.render, subtle };
    const first = await prepareClips(script, options);
    const calls = fake.calls.length;
    counts.get = 0;
    const counter = countingSubtle();
    const again = await prepareClips(script, { ...options, subtle: counter.subtle });
    expect(fake.calls.length).toBe(calls);
    expect(counts.get).toBe(script.sentences.length);
    expect(counter.digests()).toBe(script.sentences.length);
    expect(again.clips).toEqual(first.clips);
    expect(again.report.cached).toBe(script.sentences.length);
  });

  it("cacheApiClipStore opens its cache once, however many clips it reads and writes", async () => {
    const entries = new Map<string, Response>();
    const cache = {
      match: async (key: string) => entries.get(key)?.clone(),
      put: async (key: string, response: Response) => void entries.set(key, response),
      keys: async () => [...entries.keys()].map((url) => new Request(url)),
      delete: async (key: string) => entries.delete(key),
    };
    let opens = 0;
    const storage = { open: async () => (opens++, cache) } as unknown as CacheStorage;
    const store = cacheApiClipStore(storage, "impartly-briefing-audio-v1");
    await prepareClips(script, { voice: "af_heart", speed: 1, store, render: createFakeRenderer().render, subtle });
    await pruneClips(store, new Set());
    expect(opens).toBe(1);
  });
});

describe("prepareClips keeps the renderer fed (run 32)", () => {
  /** A renderer whose renders finish only when the test says so. */
  function heldRenderer() {
    const calls: { text: string; finish: () => void; fail: (e: Error) => void; signal?: AbortSignal }[] = [];
    const render: RenderSentence = (text, _voice, speed, signal) =>
      new Promise((resolve, reject) => {
        const clip = { sampleRate: 24_000, samples: new Float32Array(Math.round((text.length * 2400) / speed)) };
        const call = { text, signal, finish: () => resolve({ clip, seconds: 0.5 }), fail: reject };
        signal?.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")), { once: true });
        calls.push(call);
      });
    return { render, calls };
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** Waits until `ready()` holds: hashing goes through crypto.subtle, which may take more than one tick. */
  const until = async (ready: () => boolean) => {
    for (let i = 0; i < 1000 && !ready(); i++) await tick();
    expect(ready()).toBe(true);
  };

  it("asks for the next sentence before the last one is stored, keeping at most RENDER_LOOKAHEAD in flight", async () => {
    expect(RENDER_LOOKAHEAD).toBeGreaterThanOrEqual(2);
    const held = heldRenderer();
    let releasePut: () => void = () => undefined;
    const puts: string[] = [];
    const inner = memoryClipStore();
    const store = {
      ...inner,
      put: async (key: string, clip: AudioClip) => {
        puts.push(key);
        if (puts.length === 1) await new Promise<void>((resolve) => (releasePut = resolve)); // the first write is slow
        return inner.put(key, clip);
      },
    };
    const run = prepareClips(script, { voice: "af_heart", speed: 1, store, render: held.render, subtle });
    const n = script.sentences.length;
    await until(() => held.calls.length === Math.min(RENDER_LOOKAHEAD, n));
    held.calls[0].finish();
    await until(() => puts.length === 1);
    await tick();
    // The first clip is still being written, and the renderer already has the next ones.
    expect(puts).toHaveLength(1);
    expect(held.calls.length).toBe(Math.min(RENDER_LOOKAHEAD, n));
    expect(held.calls.slice(1).some((c) => !c.signal?.aborted)).toBe(n > 1);
    releasePut();
    for (let i = 1; i < n; i++) {
      await until(() => held.calls.length > i);
      held.calls[i].finish();
      expect(held.calls.filter((c, j) => j > i).length).toBeLessThanOrEqual(RENDER_LOOKAHEAD);
    }
    const prepared = await run;
    expect(held.calls.map((c) => c.text)).toEqual(script.sentences.map((s) => s.text));
    prepared.clips.forEach((clip, i) => expect(clip.samples.length).toBe(script.sentences[i].text.length * 2400));
    expect(prepared.report.rendered).toBe(n);
    expect(prepared.report.renderSeconds).toBeCloseTo(0.5 * n);
  });

  it("an abort cancels every render in flight", async () => {
    const held = heldRenderer();
    const controller = new AbortController();
    const run = prepareClips(script, {
      voice: "af_heart",
      speed: 1,
      store: memoryClipStore(),
      render: held.render,
      subtle,
      signal: controller.signal,
    });
    await until(() => held.calls.length === Math.min(RENDER_LOOKAHEAD, script.sentences.length));
    expect(held.calls.length).toBeGreaterThan(1);
    controller.abort();
    await expect(run).rejects.toThrow();
    expect(held.calls.every((c) => c.signal?.aborted)).toBe(true);
  });

  it("a failed render stops the run and cancels the renders queued after it", async () => {
    const held = heldRenderer();
    const run = prepareClips(script, { voice: "af_heart", speed: 1, store: memoryClipStore(), render: held.render, subtle });
    await until(() => held.calls.length === Math.min(RENDER_LOOKAHEAD, script.sentences.length));
    held.calls[0].fail(new Error("render broke"));
    await expect(run).rejects.toThrow("render broke");
    expect(held.calls.slice(1).every((c) => c.signal?.aborted)).toBe(true);
  });
});
