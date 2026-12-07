// Messages between the page (lib/speech/worker-transcriber.ts) and the Moonshine worker
// (lib/speech/stt.worker.ts, logic in lib/speech/stt-worker-core.ts). Questions are
// transcribed one at a time; the audio is transferred, not copied, and never leaves
// the device.

export type SttStage = "runtime" | "model" | "transcribe" | "worker";

export type SttRequest = { type: "load" } | { type: "transcribe"; id: number; samples: Float32Array; sampleRate: number };

export type SttReply =
  | { type: "progress"; percent?: number }
  | { type: "ready"; seconds: number }
  | { type: "text"; id: number; text: string; seconds: number }
  /** With `id`: that transcription failed. Without: loading failed. */
  | { type: "error"; stage: SttStage; message: string; id?: number };
