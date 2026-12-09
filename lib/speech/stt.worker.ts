/// <reference lib="webworker" />

// The Moonshine worker: transcribes a spoken question on the device, off the main thread
// (Phase 3). Messages in lib/speech/stt-protocol.ts; logic in lib/speech/stt-worker-core.ts.
// Same rules as the Kokoro worker (lib/briefing/kokoro.worker.ts):
//   * ONNX Runtime's WASM files come from the app, the binary checked by SHA-256; never a CDN.
//   * Every model file comes from the pinned Hugging Face commit and is checked by SHA-256
//     before use (lib/speech/pinned-files.ts); nothing else can load.
//   * The audio arrives by message and is never sent anywhere.

import { env } from "@huggingface/transformers";
import { loadMoonshine } from "./moonshine";
import { ORT_RUNTIME_PATH, prepareOrtRuntime, type OrtEnvLike } from "./ort-runtime";
import { cacheApiStore, createPinnedFiles, pinnedFetch, restrictToPinnedModels } from "./pinned-files";
import { MOONSHINE_PINNED_FILES } from "./pins";
import { createSttWorkerCore } from "./stt-worker-core";
import type { SttReply, SttRequest } from "./stt-protocol";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const networkFetch = scope.fetch.bind(scope);
const onnx = env.backends.onnx as unknown as OrtEnvLike;
if (onnx?.wasm) onnx.wasm.wasmPaths = new URL(ORT_RUNTIME_PATH, scope.location.origin).href;

const pinned = createPinnedFiles({
  files: MOONSHINE_PINNED_FILES,
  fetch: networkFetch,
  subtle: scope.crypto.subtle,
  store: typeof caches === "undefined" ? undefined : cacheApiStore(caches, "impartly-models-v1"),
});
restrictToPinnedModels(env as unknown as Record<string, unknown>, pinned);
scope.fetch = pinnedFetch(pinned, networkFetch);

const core = createSttWorkerCore({
  post: (reply: SttReply) => scope.postMessage(reply),
  async prepareRuntime() {
    // One thread: a short question decodes quickly, and the briefing's own worker is gone by then.
    await prepareOrtRuntime({ onnx, origin: scope.location.origin, fetch: networkFetch, subtle: scope.crypto.subtle, threads: 1 });
  },
  loadModel: (onPercent) => loadMoonshine({ device: "wasm", onPercent }),
});

scope.addEventListener("message", (event: MessageEvent<SttRequest>) => {
  void core.handle(event.data);
});
