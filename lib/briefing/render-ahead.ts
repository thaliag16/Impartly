// Renders a briefing's script to audio ahead of time, on the listener's own device
// (Kokoro in the browser worker: no server cost, and the device renders sentence by
// sentence so no text is cut off). Each sentence's clip is stored under a key made from
// its text, voice and speed, so a second run renders only what changed, and the player
// can play the whole briefing as one queue from the store.
//
// Returns a render report (device seconds, audio seconds, characters) for the render
// cost log (GOAL.md Phase 2, section 6 budget).
//
// The renderer is injected: the browser passes the Kokoro worker renderer
// (lib/briefing/worker-renderer.ts); tests pass a fake.

import { sha256Hex } from "../speech/pinned-files";
import { isBriefingVoice, type BriefingVoice } from "../speech/pins";
import { floatToPcm16, pcm16ToFloat } from "../speech/wav";
import type { BriefingScript } from "./script";

export interface AudioClip {
  sampleRate: number;
  samples: Float32Array;
}

/** Renders one sentence; `seconds` is the wall-clock render time. An aborted signal
 * cancels the render (lib/briefing/worker-renderer.ts is the browser's renderer). */
export type RenderSentence = (
  text: string,
  voice: BriefingVoice,
  speed: number,
  signal?: AbortSignal,
) => Promise<{ clip: AudioClip; seconds: number }>;

export interface ClipStore {
  get(key: string): Promise<AudioClip | undefined>;
  put(key: string, clip: AudioClip): Promise<void>;
  /** The stored keys (optional: a store without keys and delete is never pruned). */
  keys?(): Promise<string[]>;
  delete?(key: string): Promise<void>;
}

export interface RenderReport {
  voice: BriefingVoice;
  speed: number;
  sentences: number;
  rendered: number;
  cached: number;
  characters: number;
  /** Device time spent rendering, seconds. */
  renderSeconds: number;
  /** Length of the whole briefing's audio, seconds. */
  audioSeconds: number;
  /** Length of the audio rendered this run (not taken from the store), seconds. */
  renderedAudioSeconds: number;
  /** renderSeconds / audio seconds of what was rendered this run (0 when nothing was). */
  realTimeFactor: number;
}

export const MIN_SPEED = 0.5;
/** How many sentences prepareClips hands the renderer ahead of the store. */
export const RENDER_LOOKAHEAD = 3;
export const MAX_SPEED = 2;
/** Bumped when the renderer's output for the same text, voice and speed changes. */
const CLIP_VERSION = "kokoro-v2"; // v2: clips stored as 16-bit (run 33)

export async function clipKey(subtle: SubtleCrypto, text: string, voice: BriefingVoice, speed: number): Promise<string> {
  const hash = await sha256Hex(subtle, new TextEncoder().encode(text));
  return `${CLIP_VERSION}/${voice}/${speed.toFixed(2)}/${hash}`;
}

export interface PreparedClips {
  report: RenderReport;
  /** One clip per sentence, in play order (kept or just rendered): ready for buildQueue. */
  clips: AudioClip[];
  /** The keys of every clip this script needs in this voice and speed: what pruneClips keeps. */
  keys: Set<string>;
}

type RenderOptions = {
  voice: BriefingVoice;
  speed: number;
  store: ClipStore;
  render: RenderSentence;
  subtle: SubtleCrypto;
  signal?: AbortSignal;
  /** After each sentence: how many are done, and which one just finished, rendered now or
   * read from the store (the loading screen's time-left estimate, lib/ui/time-left.ts). */
  onProgress?: (done: number, total: number, finished: { index: number; rendered: boolean }) => void;
};

/** Renders what is missing and returns the report with every clip, so nothing is hashed
 * or read from the store a second time before playback (run 31). */
export async function prepareClips(script: BriefingScript, options: RenderOptions): Promise<PreparedClips> {
  const { voice, speed, store, render, subtle, signal, onProgress } = options;
  if (!isBriefingVoice(voice)) throw new Error(`Unknown voice: ${String(voice)}`);
  if (!(Number.isFinite(speed) && speed >= MIN_SPEED && speed <= MAX_SPEED)) {
    throw new Error(`Playback speed must be between ${MIN_SPEED} and ${MAX_SPEED}`);
  }

  const report: RenderReport = {
    voice,
    speed,
    sentences: script.sentences.length,
    rendered: 0,
    cached: 0,
    characters: 0,
    renderSeconds: 0,
    audioSeconds: 0,
    renderedAudioSeconds: 0,
    realTimeFactor: 0,
  };
  const total = script.sentences.length;
  const clips: AudioClip[] = new Array(total);
  const keys = new Set<string>();
  let done = 0;

  // Renders run ahead of the store (run 32): up to RENDER_LOOKAHEAD sentences are with the
  // renderer at once, so the worker starts the next sentence the moment it finishes one
  // instead of waiting for this thread to hash, write the clip and ask again. The worker
  // still renders one at a time, in order. A failure or an abort cancels the rest.
  const inner = new AbortController();
  const stop = () => inner.abort(signal?.reason);
  signal?.addEventListener("abort", stop, { once: true });
  type InFlight = { index: number; key: string; result: Promise<{ clip: AudioClip; seconds: number }> };
  const inFlight: InFlight[] = [];

  async function finish(entry: InFlight): Promise<void> {
    const { clip, seconds } = await entry.result;
    await store.put(entry.key, clip);
    const length = clip.samples.length / clip.sampleRate;
    report.rendered++;
    report.renderSeconds += seconds;
    report.audioSeconds += length;
    report.renderedAudioSeconds += length;
    clips[entry.index] = clip;
    onProgress?.(++done, total, { index: entry.index, rendered: true });
  }

  try {
    for (let index = 0; index < total; index++) {
      const sentence = script.sentences[index];
      signal?.throwIfAborted();
      report.characters += sentence.text.length;
      const key = await clipKey(subtle, sentence.text, voice, speed);
      keys.add(key);
      const kept = await store.get(key);
      if (kept) {
        report.cached++;
        report.audioSeconds += kept.samples.length / kept.sampleRate;
        clips[index] = kept;
        onProgress?.(++done, total, { index, rendered: false });
        continue;
      }
      if (inFlight.length >= RENDER_LOOKAHEAD) await finish(inFlight.shift()!);
      const result = render(sentence.text, voice, speed, inner.signal);
      result.catch(() => undefined); // awaited in order below; never an unhandled rejection
      inFlight.push({ index, key, result });
    }
    while (inFlight.length) await finish(inFlight.shift()!);
  } catch (error) {
    inner.abort(error);
    // Keep any clip that finished before the stop (the rest reject on the abort).
    for (const entry of inFlight.splice(0)) {
      try {
        await store.put(entry.key, (await entry.result).clip);
      } catch {
        // cancelled or failed: nothing to keep
      }
    }
    throw error;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
  report.realTimeFactor = report.renderedAudioSeconds > 0 ? report.renderSeconds / report.renderedAudioSeconds : 0;
  return { report, clips, keys };
}

/** Renders what is missing and returns only the render report. */
export async function renderAhead(script: BriefingScript, options: RenderOptions): Promise<RenderReport> {
  return (await prepareClips(script, options)).report;
}

/** The keys of every clip this script needs in this voice and speed. */
export async function scriptClipKeys(
  script: BriefingScript,
  options: { voice: BriefingVoice; speed: number; subtle: SubtleCrypto },
): Promise<Set<string>> {
  const keys = new Set<string>();
  for (const sentence of script.sentences) keys.add(await clipKey(options.subtle, sentence.text, options.voice, options.speed));
  return keys;
}

/**
 * Deletes every stored clip not in `keep` (the current briefing in the current voice and
 * speed): clips of an old voice or speed, or of an old briefing, are never played again
 * (their keys differ), so they only take up the device's storage. Returns how many went.
 */
export async function pruneClips(store: ClipStore, keep: ReadonlySet<string>): Promise<number> {
  if (!store.keys || !store.delete) return 0;
  let removed = 0;
  for (const key of await store.keys()) {
    if (keep.has(key)) continue;
    await store.delete(key);
    removed++;
  }
  return removed;
}

export function memoryClipStore(): ClipStore {
  const clips = new Map<string, AudioClip>();
  return {
    get: async (key) => clips.get(key),
    put: async (key, clip) => void clips.set(key, clip),
    keys: async () => [...clips.keys()],
    delete: async (key) => void clips.delete(key),
  };
}

/** Cache Storage needs URL keys; this made-up origin is never fetched. */
const CLIP_URL_PREFIX = "https://impartly.invalid/audio/";

/** Clips kept in the browser's Cache Storage as raw 16-bit samples (run 33): the same values
 * the briefing's WAV file holds, so nothing audible is lost, at half the size of float32.
 * Clips stored as float32 before (no x-sample-format header) still read. */
export function cacheApiClipStore(storage: CacheStorage, name: string): ClipStore {
  // Opened once per store, not once per clip (run 31).
  let opened: Promise<Cache> | null = null;
  const open = () =>
    (opened ??= storage.open(name).catch((error: unknown) => {
      opened = null; // try again next time rather than keep a failed open
      throw error;
    }));
  return {
    async get(key) {
      const hit = await (await open()).match(CLIP_URL_PREFIX + key);
      if (!hit) return undefined;
      const sampleRate = Number(hit.headers.get("x-sample-rate"));
      if (!Number.isFinite(sampleRate) || sampleRate <= 0) return undefined;
      const body = await hit.arrayBuffer();
      if (hit.headers.get("x-sample-format") === "s16") return { sampleRate, samples: pcm16ToFloat(new Int16Array(body)) };
      return { sampleRate, samples: new Float32Array(body) };
    },
    async put(key, clip) {
      const body = floatToPcm16(clip.samples);
      await (await open()).put(
        CLIP_URL_PREFIX + key,
        new Response(body.buffer, {
          headers: {
            "content-type": "application/octet-stream",
            "x-sample-rate": String(clip.sampleRate),
            "x-sample-format": "s16",
          },
        }),
      );
    },
    async keys() {
      const requests = await (await open()).keys();
      return requests.map((r) => r.url).filter((url) => url.startsWith(CLIP_URL_PREFIX)).map((url) => url.slice(CLIP_URL_PREFIX.length));
    },
    async delete(key) {
      await (await open()).delete(CLIP_URL_PREFIX + key);
    },
  };
}
