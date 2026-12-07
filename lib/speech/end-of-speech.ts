// When to stop listening to a spoken question (Phase 3): a short energy check on the
// device, no model. Speech is a frame clearly louder than the room's noise floor and not
// a click (a click is one sharp peak, so its peak is far above its average level).
//   * done: the speaker started and then went quiet for `silenceMs`;
//   * no_speech: nobody spoke within `noSpeechMs`;
//   * max: the question ran to `maxMs`.

export const END_OF_SPEECH = Object.freeze({ silenceMs: 600, noSpeechMs: 5_000, maxMs: 10_000 });

export type EndOfSpeechState = "listening" | "done" | "no_speech" | "max";

export interface EndOfSpeechOptions {
  silenceMs?: number;
  noSpeechMs?: number;
  maxMs?: number;
}

/** Quietest level that can count as speech (RMS of full scale), whatever the room. */
const MIN_SPEECH_RMS = 0.01;
/** Speech must be this many times the noise floor. */
const OVER_FLOOR = 4;
/** Peak over RMS above this is a click, not a voice (a sine is 1.4; speech is about 3 to 6). */
const MAX_CREST = 8;
/** Voiced time needed before the question counts as started. */
const MIN_SPEECH_MS = 120;

export function createEndOfSpeech(options: EndOfSpeechOptions = {}) {
  const silenceMs = options.silenceMs ?? END_OF_SPEECH.silenceMs;
  const noSpeechMs = options.noSpeechMs ?? END_OF_SPEECH.noSpeechMs;
  const maxMs = options.maxMs ?? END_OF_SPEECH.maxMs;
  let elapsed = 0;
  let voiced = 0;
  let quiet = 0;
  let started = false;
  let floor: number | null = null;
  let state: EndOfSpeechState = "listening";

  return {
    push(frame: Float32Array, sampleRate: number): EndOfSpeechState {
      if (state !== "listening" || frame.length === 0) return state;
      let sum = 0;
      let peak = 0;
      for (let i = 0; i < frame.length; i++) {
        const v = frame[i];
        sum += v * v;
        const a = v < 0 ? -v : v;
        if (a > peak) peak = a;
      }
      const rms = Math.sqrt(sum / frame.length);
      const ms = (frame.length / sampleRate) * 1000;
      elapsed += ms;

      const threshold = Math.max(MIN_SPEECH_RMS, (floor ?? 0) * OVER_FLOOR);
      const isVoice = rms >= threshold && peak / Math.max(rms, 1e-9) <= MAX_CREST;
      if (isVoice) {
        voiced += ms;
        quiet = 0;
        if (voiced >= MIN_SPEECH_MS) started = true;
      } else {
        quiet += ms;
        // The floor follows the room while nobody speaks.
        floor = floor === null ? rms : Math.min(floor * 0.9 + rms * 0.1, Math.max(floor, rms));
      }

      if (elapsed >= maxMs - 1e-6) state = "max";
      else if (started && quiet >= silenceMs - 1e-6) state = "done";
      else if (!started && elapsed >= noSpeechMs - 1e-6) state = "no_speech";
      return state;
    },
  };
}
