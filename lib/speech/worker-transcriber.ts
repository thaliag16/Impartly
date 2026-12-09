// The page's side of on-device transcription (Phase 3): a SpeechToText that runs
// Moonshine in a worker (lib/speech/stt.worker.ts), so the page stays responsive and the
// question's audio never leaves the device.
import type { SpeechToText } from "./speech-to-text";
import type { SttReply, SttRequest, SttStage } from "./stt-protocol";

export class SttError extends Error {
  constructor(
    readonly stage: SttStage,
    message: string,
  ) {
    super(message);
    this.name = "SttError";
  }
}

export interface SttWorkerLike {
  postMessage(message: SttRequest, transfer?: Transferable[]): void;
  addEventListener(type: "message", listener: (event: { data: SttReply }) => void): void;
  addEventListener(type: "error", listener: (event: { message?: string }) => void): void;
  terminate(): void;
}

/** The app's Moonshine worker; the bundler builds the file from this `new URL(...)`. */
export function createSttWorker(): SttWorkerLike {
  return new Worker(new URL("./stt.worker.ts", import.meta.url), { type: "module" }) as unknown as SttWorkerLike;
}

export interface WorkerTranscriber extends SpeechToText {
  /** Starts the worker and loads the model; later calls share the first. */
  load(): Promise<void>;
}

export function createWorkerTranscriber(options: {
  createWorker?: () => SttWorkerLike;
  onProgress?: (percent: number | undefined) => void;
} = {}): WorkerTranscriber {
  const createWorker = options.createWorker ?? createSttWorker;
  let worker: SttWorkerLike | null = null;
  let loading: Promise<void> | null = null;
  let settleLoad: { resolve: () => void; reject: (e: Error) => void } | null = null;
  const pending = new Map<number, { resolve: (t: string) => void; reject: (e: Error) => void }>();
  let nextId = 1;

  function failAll(error: Error) {
    for (const p of pending.values()) p.reject(error);
    pending.clear();
    settleLoad?.reject(error);
    settleLoad = null;
    loading = null;
  }

  function start(): SttWorkerLike {
    if (worker) return worker;
    const w = createWorker();
    w.addEventListener("message", ({ data }) => {
      switch (data.type) {
        case "progress":
          options.onProgress?.(data.percent);
          return;
        case "ready":
          settleLoad?.resolve();
          settleLoad = null;
          return;
        case "text":
          pending.get(data.id)?.resolve(data.text);
          pending.delete(data.id);
          return;
        case "error": {
          const error = new SttError(data.stage, data.message);
          if (data.id === undefined) {
            failAll(error);
            return;
          }
          pending.get(data.id)?.reject(error);
          pending.delete(data.id);
          return;
        }
      }
    });
    w.addEventListener("error", (event) => failAll(new SttError("worker", `The speech-to-text worker stopped: ${event.message || "no details given"}`)));
    worker = w;
    return w;
  }

  return {
    load() {
      loading ??= new Promise<void>((resolve, reject) => {
        settleLoad = { resolve, reject };
        start().postMessage({ type: "load" });
      });
      return loading;
    },
    transcribe(samples, sampleRate) {
      const id = nextId++;
      const w = start();
      return new Promise<string>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        w.postMessage({ type: "transcribe", id, samples, sampleRate }, [samples.buffer]);
      });
    },
    async dispose() {
      worker?.terminate();
      worker = null;
      failAll(new SttError("worker", "The speech-to-text worker was stopped"));
    },
  };
}
