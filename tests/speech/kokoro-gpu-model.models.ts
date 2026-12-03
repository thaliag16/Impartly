// The graphics-chip (WebGPU) path's model file: onnx/model.onnx, the full-precision Kokoro
// weights, pinned in scripts/model-pins.json and verified by SHA-256 like the rest.
//
// CI has no GPU, so this cannot run WebGPU. It checks what CI can: the pinned file is a
// working Kokoro model, loaded with the same options the worker uses for the graphics
// chip (lib/speech/kokoro.ts, kokoroLoadOptions("webgpu"): dtype fp32) but on the CPU,
// and it speaks a sentence to the end. The real WebGPU speed is an iPhone measurement
// (render_log rows with render_path "webgpu").

import { env } from "@huggingface/transformers";
import { KokoroTTS } from "kokoro-js";
import { beforeAll, describe, expect, it } from "vitest";
import { MODELS_DIR, readPins, verifyModel } from "../../scripts/fetch-models.mjs";
import { speechSpan } from "../../lib/speech/audio-checks";
import { KOKORO_MODEL_ID, kokoroLoadOptions, kokoroModelFile, renderSentence } from "../../lib/speech/kokoro";

const { kokoro: pins } = await readPins();
const verified = await verifyModel(pins, MODELS_DIR);
const required = process.env.CI === "true" || process.env.REQUIRE_MODELS === "1";

describe.skipIf(!verified.ok && !required)("the graphics-chip model file (fp32) renders speech", () => {
  let tts: KokoroTTS;

  beforeAll(async () => {
    if (!verified.ok) throw new Error(`Kokoro model files not verified:\n  ${verified.problems.join("\n  ")}`);
    expect(pins.files.map((f: { path: string }) => f.path)).toContain(kokoroModelFile("webgpu"));
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    env.localModelPath = `${MODELS_DIR}/`;
    tts = await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, { dtype: kokoroLoadOptions("webgpu").dtype, device: "cpu" });
  });

  it("speaks a sentence to the end in both voices", async () => {
    const text = "Larkspur Robotics raised forty million dollars in a round led by Fernhill Capital.";
    for (const voice of ["af_heart", "bm_daniel"]) {
      const { audio, sampleRate, seconds } = await renderSentence(tts, text, voice);
      expect(sampleRate).toBe(24000);
      const span = speechSpan(audio, sampleRate);
      console.log(`fp32 on CPU (${voice}): ${(audio.length / sampleRate).toFixed(2)}s of audio in ${seconds.toFixed(2)}s`);
      expect(span.end - span.start, voice).toBeGreaterThan(2);
      expect(span.trailingSilence, voice).toBeLessThanOrEqual(0.75);
    }
  });
});
