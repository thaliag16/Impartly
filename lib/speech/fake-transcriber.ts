// UI tests only (IMPARTLY_E2E_FAKE_RENDER=1, like the stand-in renderer): a transcriber
// that loads no model and reports the clip's length, so the tests can check the recorded
// audio reached transcription.
import type { WorkerTranscriber } from "./worker-transcriber";

export function createFakeTranscriber(): WorkerTranscriber {
  return {
    load: async () => undefined,
    async transcribe(samples, sampleRate) {
      if (samples.length === 0) return "";
      return `stand-in question, ${(samples.length / sampleRate).toFixed(1)} seconds`;
    },
    dispose: async () => undefined,
  };
}
