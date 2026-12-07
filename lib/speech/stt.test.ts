// On-device transcription of a spoken question (Phase 3): the pinned Moonshine files,
// the worker's logic, and the page's client, with fakes (no model, no network).
import { describe, expect, it } from "vitest";
import modelPins from "../../scripts/model-pins.json";
import { MOONSHINE_PINNED_FILES } from "./pins";
import { createSttWorkerCore } from "./stt-worker-core";
import type { SttReply, SttRequest } from "./stt-protocol";
import { createWorkerTranscriber, SttError, type SttWorkerLike } from "./worker-transcriber";

describe("MOONSHINE_PINNED_FILES", () => {
  it("is exactly the Moonshine files in scripts/model-pins.json, each with its SHA-256", () => {
    const m = modelPins.moonshine;
    expect(MOONSHINE_PINNED_FILES).toEqual(
      m.files.map((f) => ({ repo: m.repo, revision: m.revision, path: f.path, sha256: f.sha256 })),
    );
    expect(MOONSHINE_PINNED_FILES.every((f) => /^[0-9a-f]{64}$/.test(f.sha256))).toBe(true);
    expect(MOONSHINE_PINNED_FILES.map((f) => f.path)).toContain("onnx/decoder_model_merged_q4.onnx");
  });
});

describe("createSttWorkerCore", () => {
  function setup(over: Partial<Parameters<typeof createSttWorkerCore>[0]> = {}) {
    const replies: SttReply[] = [];
    const calls: string[] = [];
    const core = createSttWorkerCore({
      post: (r) => replies.push(r),
      prepareRuntime: async () => {
        calls.push("runtime");
      },
      loadModel: async (onPercent) => {
        calls.push("model");
        onPercent(50);
        return {
          transcribe: async (samples, rate) => {
            calls.push(`transcribe ${samples.length}@${rate}`);
            return "how big was the round";
          },
          dispose: async () => undefined,
        };
      },
      ...over,
    });
    return { core, replies, calls };
  }

  it("loads the runtime, then the model, once, reporting progress", async () => {
    const { core, replies, calls } = setup();
    await core.handle({ type: "load" });
    await core.handle({ type: "load" });
    expect(calls).toEqual(["runtime", "model"]);
    expect(replies.filter((r) => r.type === "progress")).toEqual([{ type: "progress", percent: 50 }]);
    expect(replies.filter((r) => r.type === "ready")).toHaveLength(1);
  });

  it("transcribes (loading first if needed) and answers with the request's id", async () => {
    const { core, replies, calls } = setup();
    await core.handle({ type: "transcribe", id: 7, samples: new Float32Array(16_000), sampleRate: 16_000 });
    expect(calls).toEqual(["runtime", "model", "transcribe 16000@16000"]);
    const text = replies.find((r) => r.type === "text");
    expect(text).toMatchObject({ type: "text", id: 7, text: "how big was the round" });
  });

  it("reports each failure with its stage", async () => {
    const runtime = setup({
      prepareRuntime: async () => {
        throw new Error("bad wasm");
      },
    });
    await runtime.core.handle({ type: "transcribe", id: 1, samples: new Float32Array(1), sampleRate: 16_000 });
    expect(runtime.replies.find((r) => r.type === "error")).toMatchObject({ stage: "runtime", message: expect.stringContaining("bad wasm") });

    const model = setup({
      loadModel: async () => {
        throw new Error("HTTP 503");
      },
    });
    await model.core.handle({ type: "load" });
    expect(model.replies.find((r) => r.type === "error")).toMatchObject({ stage: "model" });

    const transcribe = setup({
      loadModel: async () => ({
        transcribe: async () => {
          throw new Error("decode failed");
        },
        dispose: async () => undefined,
      }),
    });
    await transcribe.core.handle({ type: "transcribe", id: 3, samples: new Float32Array(1), sampleRate: 16_000 });
    expect(transcribe.replies.find((r) => r.type === "error")).toMatchObject({ stage: "transcribe", id: 3 });
  });

  it("can load again after a failed load", async () => {
    let tries = 0;
    const { core, replies } = setup({
      prepareRuntime: async () => {
        if (++tries === 1) throw new Error("offline");
      },
    });
    await core.handle({ type: "load" });
    await core.handle({ type: "load" });
    expect(replies.filter((r) => r.type === "ready")).toHaveLength(1);
  });
});

/** A worker that runs the real core in-process (messages copied, like postMessage). */
function inProcessWorker(core: (post: (r: SttReply) => void) => ReturnType<typeof createSttWorkerCore>) {
  const listeners: ((e: { data: SttReply }) => void)[] = [];
  const posted: { message: SttRequest; transfer?: Transferable[] }[] = [];
  let terminated = false;
  const c = core((r) => queueMicrotask(() => listeners.forEach((l) => l({ data: r }))));
  const worker: SttWorkerLike = {
    postMessage(message, transfer) {
      posted.push({ message, transfer });
      void c.handle(message);
    },
    addEventListener(type: string, listener: (e: never) => void) {
      if (type === "message") listeners.push(listener as (e: { data: SttReply }) => void);
    },
    terminate() {
      terminated = true;
    },
  };
  return { worker, posted, isTerminated: () => terminated };
}

describe("createWorkerTranscriber", () => {
  const core = (text = "who led the round") => (post: (r: SttReply) => void) =>
    createSttWorkerCore({
      post,
      prepareRuntime: async () => undefined,
      loadModel: async (onPercent) => {
        onPercent(30);
        return { transcribe: async () => text, dispose: async () => undefined };
      },
    });

  it("transcribes through the worker, transferring the samples, and reports load progress", async () => {
    const w = inProcessWorker(core());
    const percents: (number | undefined)[] = [];
    const stt = createWorkerTranscriber({ createWorker: () => w.worker, onProgress: (p) => percents.push(p) });
    const samples = new Float32Array(8_000);
    await expect(stt.transcribe(samples, 16_000)).resolves.toBe("who led the round");
    expect(percents).toContain(30);
    const sent = w.posted.find((p) => p.message.type === "transcribe")!;
    expect(sent.transfer).toEqual([samples.buffer]);
  });

  it("starts one worker and loads once across questions", async () => {
    let made = 0;
    const w = inProcessWorker(core());
    const stt = createWorkerTranscriber({
      createWorker: () => {
        made += 1;
        return w.worker;
      },
    });
    await stt.load();
    await stt.transcribe(new Float32Array(10), 16_000);
    await stt.transcribe(new Float32Array(10), 16_000);
    expect(made).toBe(1);
    expect(w.posted.filter((p) => p.message.type === "load")).toHaveLength(1);
  });

  it("rejects with the failing stage", async () => {
    const w = inProcessWorker((post) =>
      createSttWorkerCore({
        post,
        prepareRuntime: async () => undefined,
        loadModel: async () => {
          throw new Error("HTTP 503");
        },
      }),
    );
    const stt = createWorkerTranscriber({ createWorker: () => w.worker });
    const error = await stt.transcribe(new Float32Array(10), 16_000).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SttError);
    expect((error as SttError).stage).toBe("model");
  });

  it("dispose stops the worker", async () => {
    const w = inProcessWorker(core());
    const stt = createWorkerTranscriber({ createWorker: () => w.worker });
    await stt.load();
    await stt.dispose();
    expect(w.isTerminated()).toBe(true);
  });
});

describe("createFakeTranscriber (UI tests only)", () => {
  it("says how long the clip was, so the tests can see the real recording reached it", async () => {
    const { createFakeTranscriber } = await import("./fake-transcriber");
    const stt = createFakeTranscriber();
    await expect(stt.transcribe(new Float32Array(24_000), 16_000)).resolves.toBe("stand-in question, 1.5 seconds");
    await expect(stt.transcribe(new Float32Array(0), 16_000)).resolves.toBe("");
  });
});
