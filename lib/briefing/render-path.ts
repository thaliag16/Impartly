// Which engine renders the briefing on this device, and what to do when it fails.
//
// Thalia's iPhone test on /spike/voice (2026-12-02, iOS Safari 27.2, cross-origin
// isolated): the 8-bit model on WASM rendered at 0.61x real time with 4 threads and about
// 0.4x with 1, too slow for a 10-minute briefing. So, in order of preference:
//   1. "webgpu": the graphics chip, when navigator.gpu hands over an adapter. Loads the
//      full-precision model (onnx/model.onnx, pinned like the rest; lib/speech/kokoro.ts).
//   2. "wasm-4": the 8-bit model on WASM with 4 threads, when the page is cross-origin
//      isolated (threads need SharedArrayBuffer).
//   3. "wasm-1": the same with 1 thread.
// A path that fails to load, or (for the graphics chip) whose first short render comes
// back silent or broken, is disposed and the next one is tried. Which path ran is recorded
// in the render log (render_path).

import type { RenderSentence } from "./render-ahead";
import type { WorkerDevice } from "./worker-protocol";

export const RENDER_PATHS = ["webgpu", "wasm-4", "wasm-1"] as const;
export type RenderPath = (typeof RENDER_PATHS)[number];

/** How long to wait for navigator.gpu.requestAdapter() before treating it as "no GPU". */
export const GPU_ADAPTER_TIMEOUT_MS = 2000;

/** The part of navigator.gpu this reads (a fake in unit tests). */
export interface GpuLike {
  requestAdapter(): Promise<unknown>;
}

/** True only when the browser hands over a WebGPU adapter in time. Never throws. */
export async function hasGpuAdapter(gpu: GpuLike | null | undefined, timeoutMs = GPU_ADAPTER_TIMEOUT_MS): Promise<boolean> {
  if (!gpu || typeof gpu.requestAdapter !== "function") return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const adapter = await Promise.race([Promise.resolve().then(() => gpu.requestAdapter()), timeout]);
    return adapter !== null && adapter !== undefined;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** `mobile`: a phone or tablet (deviceClassHint). Its tab is killed when the full-precision
 *  model loads for the graphics chip, and a killed tab can't fall back, so it goes straight
 *  to the 8-bit model on WASM (iPhone, 2026-12-21: "A problem repeatedly occurred"). */
export async function chooseRenderPath(env: {
  gpu?: GpuLike | null;
  crossOriginIsolated: boolean;
  mobile?: boolean;
  timeoutMs?: number;
}): Promise<RenderPath> {
  if (!env.mobile && (await hasGpuAdapter(env.gpu, env.timeoutMs))) return "webgpu";
  return env.crossOriginIsolated ? "wasm-4" : "wasm-1";
}

/** The worker's device and thread count for a path. */
export function renderPathOptions(path: RenderPath): { device: WorkerDevice; threads: number } {
  switch (path) {
    case "webgpu":
      return { device: "webgpu", threads: 1 };
    case "wasm-4":
      return { device: "wasm", threads: 4 };
    case "wasm-1":
      return { device: "wasm", threads: 1 };
  }
}

/** The chosen path first, then the slower paths this page can still run. */
export function fallbackPaths(first: RenderPath, crossOriginIsolated: boolean): RenderPath[] {
  const order = RENDER_PATHS.slice(RENDER_PATHS.indexOf(first));
  return order.filter((path) => path === first || path !== "wasm-4" || crossOriginIsolated);
}

/** A renderer as /listen and /spike/voice use it (lib/briefing/worker-renderer.ts). */
export interface PathRenderer {
  load(): Promise<unknown>;
  render: RenderSentence;
  dispose(): void;
}

const WARM_UP_TEXT = "Ready.";
/** Peak level below which a warm-up render counts as silent. */
const SILENT_PEAK = 1e-3;

/**
 * Renders one short word and checks the audio is real: some samples, all finite, not
 * silent. Catches a graphics chip that loads the model but computes nothing useful.
 */
export async function warmUpCheck(render: RenderSentence, signal?: AbortSignal): Promise<void> {
  const { clip } = await render(WARM_UP_TEXT, "af_heart", 1, signal);
  const samples = clip.samples;
  if (!samples.length) throw new Error("The warm-up render returned no audio");
  let peak = 0;
  for (const value of samples) {
    if (!Number.isFinite(value)) throw new Error("The warm-up render's audio is not finite");
    peak = Math.max(peak, Math.abs(value));
  }
  if (peak < SILENT_PEAK) throw new Error("The warm-up render came back silent");
}

const abortError = () => new DOMException("The render was cancelled", "AbortError");

/**
 * Loads the first path that works: create its renderer, load it, run `check` (if given),
 * and return it. A failed path's renderer is disposed before the next is tried. Rejects
 * with the last path's error when none works, or with an AbortError when aborted.
 */
export async function prepareRenderer<R extends PathRenderer>(options: {
  paths: readonly RenderPath[];
  create: (path: RenderPath) => R;
  check?: (renderer: R, path: RenderPath) => Promise<void>;
  onFallback?: (from: RenderPath, error: Error) => void;
  signal?: AbortSignal;
}): Promise<{ renderer: R; path: RenderPath; failed: { path: RenderPath; message: string }[] }> {
  const { paths, create, check, onFallback, signal } = options;
  if (!paths.length) throw new Error("No render path to try");
  const failed: { path: RenderPath; message: string }[] = [];
  let last: Error | null = null;
  for (const path of paths) {
    if (signal?.aborted) throw abortError();
    const renderer = create(path);
    try {
      await renderer.load();
      if (signal?.aborted) throw abortError();
      if (check) await check(renderer, path);
      if (signal?.aborted) throw abortError();
      return { renderer, path, failed };
    } catch (error) {
      renderer.dispose();
      if (signal?.aborted) throw abortError();
      last = error instanceof Error ? error : new Error(String(error));
      failed.push({ path, message: last.message });
      if (path !== paths[paths.length - 1]) onFallback?.(path, last);
    }
  }
  throw last!;
}

/** A renderer that prepares itself (loads the model) on the first sentence it is asked
 * for, so a briefing whose clips are all cached never downloads or starts the model.
 * Calls made while it prepares share the one preparation; a failed preparation rejects
 * every call with the same error and is not retried (the player asks for a reload). */
export function lazyRender(prepare: () => Promise<RenderSentence>): {
  render: RenderSentence;
  started: () => boolean;
  /** Starts preparing now (e.g. while a question is spoken) without rendering anything. */
  warm: () => Promise<void>;
} {
  let ready: Promise<RenderSentence> | null = null;
  return {
    render: (text, voice, speed, signal) => {
      ready ??= prepare();
      return ready.then((render) => render(text, voice, speed, signal));
    },
    started: () => ready !== null,
    warm: () => {
      ready ??= prepare();
      return ready.then(() => undefined);
    },
  };
}
