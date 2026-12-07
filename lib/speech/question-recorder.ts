// Records one spoken question (Phase 3): mic samples go to the end-of-speech check until
// the speaker goes quiet, then the mic is let go. The clip stays in memory on the device;
// nothing is uploaded or stored (the transcriber runs on the device too).
import { createEndOfSpeech, type EndOfSpeechOptions } from "./end-of-speech";

export type RecordReason = "done" | "no_speech" | "max" | "cancelled";

export interface RecordedQuestion {
  samples: Float32Array;
  sampleRate: number;
  reason: RecordReason;
}

/** The audio source: mic samples in chunks (a fake in tests). */
export interface RecorderAudio {
  sampleRate: number;
  start(onChunk: (samples: Float32Array) => void): void;
  stop(): Promise<void>;
}

export function recordQuestion(
  audio: RecorderAudio,
  options: EndOfSpeechOptions & { signal?: AbortSignal } = {},
): Promise<RecordedQuestion> {
  const detector = createEndOfSpeech(options);
  const chunks: Float32Array[] = [];
  return new Promise((resolve) => {
    let finished = false;
    const finish = (reason: RecordReason) => {
      if (finished) return;
      finished = true;
      options.signal?.removeEventListener("abort", onAbort);
      const length = chunks.reduce((n, c) => n + c.length, 0);
      const samples = new Float32Array(length);
      let at = 0;
      for (const c of chunks) {
        samples.set(c, at);
        at += c.length;
      }
      void audio.stop().finally(() => resolve({ samples, sampleRate: audio.sampleRate, reason }));
    };
    const onAbort = () => finish("cancelled");
    if (options.signal?.aborted) {
      audio.start(() => undefined);
      finish("cancelled");
      return;
    }
    options.signal?.addEventListener("abort", onAbort);
    audio.start((chunk) => {
      if (finished) return;
      chunks.push(chunk.slice());
      const state = detector.push(chunk, audio.sampleRate);
      if (state !== "listening") finish(state);
    });
  });
}

/** The browser's mic as a RecorderAudio: a Web Audio processor reads the stream. Its
 * output is silent (a zero gain), so nothing plays while the mic is open (CLAUDE.md).
 * The AudioContext is created by the caller inside the tap, which iOS requires. */
export function micAudio(stream: MediaStream, context: AudioContext): RecorderAudio {
  const source = context.createMediaStreamSource(stream);
  // ScriptProcessorNode is old but runs everywhere, iOS Safari included, with no extra file.
  const processor = context.createScriptProcessor(2048, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;
  return {
    sampleRate: context.sampleRate,
    start(onChunk) {
      processor.onaudioprocess = (event) => onChunk(event.inputBuffer.getChannelData(0));
      source.connect(processor);
      processor.connect(mute);
      mute.connect(context.destination);
      void context.resume().catch(() => undefined);
    },
    async stop() {
      processor.onaudioprocess = null;
      source.disconnect();
      processor.disconnect();
      mute.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      await context.close().catch(() => undefined);
    },
  };
}
