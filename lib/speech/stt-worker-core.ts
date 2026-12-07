// The Moonshine worker's logic, apart from the worker globals so it can be tested.
// Loads once (runtime, then model); a failed load can be tried again.
import type { SpeechToText } from "./speech-to-text";
import type { SttReply, SttRequest, SttStage } from "./stt-protocol";

class StageError extends Error {
  constructor(
    readonly stage: SttStage,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
  }
}

export function createSttWorkerCore(deps: {
  post: (reply: SttReply) => void;
  prepareRuntime: () => Promise<void>;
  loadModel: (onPercent: (percent: number) => void) => Promise<SpeechToText>;
}) {
  let model: Promise<SpeechToText> | null = null;

  function load(): Promise<SpeechToText> {
    model ??= (async () => {
      const began = performance.now();
      try {
        await deps.prepareRuntime();
      } catch (error) {
        throw new StageError("runtime", error);
      }
      let stt: SpeechToText;
      try {
        stt = await deps.loadModel((percent) => deps.post({ type: "progress", percent }));
      } catch (error) {
        throw new StageError("model", error);
      }
      deps.post({ type: "ready", seconds: (performance.now() - began) / 1000 });
      return stt;
    })().catch((error: unknown) => {
      model = null; // let a later request try again
      throw error;
    });
    return model;
  }

  const fail = (error: unknown, id?: number) => {
    const stage = error instanceof StageError ? error.stage : "transcribe";
    deps.post({ type: "error", stage, message: error instanceof Error ? error.message : String(error), ...(id === undefined ? {} : { id }) });
  };

  return {
    async handle(request: SttRequest) {
      if (request.type === "load") {
        await load().catch((error: unknown) => fail(error));
        return;
      }
      let stt: SpeechToText;
      try {
        stt = await load();
      } catch (error) {
        fail(error, request.id);
        return;
      }
      try {
        const began = performance.now();
        const text = await stt.transcribe(request.samples, request.sampleRate);
        deps.post({ type: "text", id: request.id, text, seconds: (performance.now() - began) / 1000 });
      } catch (error) {
        fail(error, request.id);
      }
    },
  };
}
