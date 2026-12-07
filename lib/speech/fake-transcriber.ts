// UI tests only (IMPARTLY_E2E_FAKE_RENDER=1, like the stand-in renderer): a transcriber
// that loads no model and reports the clip's length, so the tests can check the recorded
// audio reached transcription. A UI test can set window.__impartlyFakeSttLoadMs to make
// its "download" slow, reporting progress like the real worker (run 50).
import type { WorkerTranscriber } from "./worker-transcriber";

export function createFakeTranscriber(options: { onProgress?: (percent: number | undefined) => void } = {}): WorkerTranscriber {
  const loadMs = Number((globalThis as { __impartlyFakeSttLoadMs?: unknown }).__impartlyFakeSttLoadMs) || 0;
  let loading: Promise<void> | null = null;
  const load = () =>
    (loading ??= (async () => {
      const steps = 10;
      for (let i = 0; i < steps && loadMs > 0; i++) {
        options.onProgress?.((i / steps) * 100);
        await new Promise((resolve) => setTimeout(resolve, loadMs / steps));
      }
      options.onProgress?.(100);
    })());
  return {
    load,
    async transcribe(samples, sampleRate) {
      await load();
      if (samples.length === 0) return "";
      return `stand-in question, ${(samples.length / sampleRate).toFixed(1)} seconds`;
    },
    dispose: async () => undefined,
  };
}
