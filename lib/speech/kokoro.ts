// The one place that says which Kokoro model the app loads and how it renders text.
// Shared by the briefing's Kokoro worker (lib/briefing/kokoro.worker.ts), the speech-test
// route and the model tests, so the tests exercise the same code path the app runs.

import type { KokoroTTS } from "kokoro-js";
import { splitSentences } from "./sentences";

/** Hugging Face repository kokoro-js loads. The pinned revision and file hashes live in
 * scripts/model-pins.json; the app loads them only through lib/speech/pinned-files.ts. */
export const KOKORO_MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
/** 8-bit quantized weights (onnx/model_quantized.onnx) on CPU and WASM. */
export const KOKORO_CPU_DTYPE = "q8";
/** Full-precision weights (onnx/model.onnx) on the graphics chip (WebGPU): kokoro-js's
 * recommended dtype there; the 8-bit model's quantized operators run on the CPU anyway. */
export const KOKORO_GPU_DTYPE = "fp32";

/** Where the browser worker runs Kokoro: WebAssembly on the CPU, or WebGPU on the graphics chip. */
export type KokoroDevice = "wasm" | "webgpu";

/** What KokoroTTS.from_pretrained gets for each device. The only place a dtype is chosen. */
export function kokoroLoadOptions(device: KokoroDevice): { dtype: typeof KOKORO_CPU_DTYPE | typeof KOKORO_GPU_DTYPE; device: KokoroDevice } {
  return device === "webgpu" ? { dtype: KOKORO_GPU_DTYPE, device } : { dtype: KOKORO_CPU_DTYPE, device: "wasm" };
}

/** The pinned weights file each device loads (Transformers.js's file name for the dtype). */
export function kokoroModelFile(device: KokoroDevice): string {
  return kokoroLoadOptions(device).dtype === KOKORO_GPU_DTYPE ? "onnx/model.onnx" : "onnx/model_quantized.onnx";
}

export type RenderedSentence = {
  index: number;
  text: string;
  audio: Float32Array;
  sampleRate: number;
  /** Wall-clock render time, seconds. */
  seconds: number;
};

/** The part of KokoroTTS the render path uses (a fake in unit tests). */
export interface KokoroLike {
  generate(text: string, options: { voice: never; speed: number }): Promise<{ audio: Float32Array; sampling_rate: number }>;
}

/** Renders one sentence chunk. The samples are a copy, so they can be transferred. */
export async function renderSentence(
  tts: KokoroLike,
  text: string,
  voice: string,
  speed = 1,
): Promise<{ audio: Float32Array; sampleRate: number; seconds: number }> {
  const began = performance.now();
  // The voice name is checked by the library; an unknown one throws.
  const result = await tts.generate(text, { voice: voice as never, speed });
  return {
    // Copy, so the buffer can be transferred or kept without sharing model memory.
    audio: new Float32Array(result.audio),
    sampleRate: result.sampling_rate,
    seconds: (performance.now() - began) / 1000,
  };
}

/** Renders text one sentence at a time (Kokoro cuts off long input), in order. */
export async function* renderBySentence(
  tts: KokoroLike | KokoroTTS,
  input: string | string[],
  voice: string,
  speed = 1,
): AsyncGenerator<RenderedSentence> {
  const sentences = typeof input === "string" ? splitSentences(input) : input;
  for (let index = 0; index < sentences.length; index++) {
    yield { index, text: sentences[index], ...(await renderSentence(tts, sentences[index], voice, speed)) };
  }
}
