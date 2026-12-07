// GOAL.md Phase 3: "Median time from end of question to first answer audio < 5 s over 20
// test questions" (run 42). Each of lib/answer/latency-questions.ts's 20 questions is
// spoken by Kokoro (not timed), then timed through the app's own steps: the quiet window,
// the end cue, Moonshine transcription, the answer stream to its first sentence, and the
// Kokoro render of that sentence (lib/answer/latency.ts adds them up).
//
// Two modes:
// * Default (every CI run, free): the answer comes from the stand-in answerer, so only the
//   on-device steps are real. Reported, not gated: CI's CPU is not the phone.
// * Real (ANSWER_LATENCY_REAL=1 with ANTHROPIC_API_KEY; the "Answer latency" job, run by
//   hand only): the answer comes from the Claude provider with web search capped at
//   MAX_SEARCHES_PER_ANSWER. This spends money (20 answers) and is gated on the 5 s median.
//
// The result goes to bench-results/answer-latency.json. The phone's own number is the
// player's data-answer-ms (end of recording to first answer audio; add the quiet window).
//   npm run fetch:models && npm run test:models

import { mkdir, writeFile } from "node:fs/promises";
import { env } from "@huggingface/transformers";
import { KokoroTTS } from "kokoro-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildCue } from "../../app/spike/tone";
import { answerQuestion, createAnswerClient } from "../../lib/answer/claude";
import { fakeAnswerer } from "../../lib/answer/fake-answerer";
import { formatLatency, measureAnswerLatency, summarizeLatency, type LatencyRow } from "../../lib/answer/latency";
import { LATENCY_QUESTIONS } from "../../lib/answer/latency-questions";
import { searchCapFromEnv } from "../../lib/answer/prompt";
import type { AnswerContext, AnswerOptions, AnswerResult } from "../../lib/answer/types";
import { KOKORO_CPU_DTYPE, KOKORO_MODEL_ID, renderBySentence } from "../../lib/speech/kokoro";
import { loadMoonshine } from "../../lib/speech/moonshine";
import type { SpeechToText } from "../../lib/speech/speech-to-text";
import { decodeWav } from "../../lib/speech/wav";
import { MODELS_DIR, readPins, verifyModel } from "../../scripts/fetch-models.mjs";

const pins = await readPins();
const checks = await Promise.all([verifyModel(pins.kokoro, MODELS_DIR), verifyModel(pins.moonshine, MODELS_DIR)]);
const verified = checks.every((check) => check.ok);
const required = process.env.CI === "true" || process.env.REQUIRE_MODELS === "1";
const real = process.env.ANSWER_LATENCY_REAL === "1";
const VOICE = "af_heart";

async function speak(tts: KokoroTTS, text: string) {
  const parts: Float32Array[] = [];
  let sampleRate = 24_000;
  for await (const chunk of renderBySentence(tts, text, VOICE, 1)) {
    parts.push(chunk.audio);
    sampleRate = chunk.sampleRate;
  }
  const samples = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((offset, part) => (samples.set(part, offset), offset + part.length), 0);
  return { samples, sampleRate };
}

describe.skipIf(!verified && !required)(`answer latency over 20 questions (${real ? "real Claude answers" : "stand-in answers"})`, () => {
  let tts: KokoroTTS;
  let stt: SpeechToText;
  let answer: (question: string, ctx: AnswerContext, options: AnswerOptions) => Promise<AnswerResult>;
  const searchCap = searchCapFromEnv(process.env.MAX_SEARCHES_PER_ANSWER);

  beforeAll(async () => {
    if (!verified) throw new Error(`model files not verified:\n  ${checks.flatMap((check) => check.problems).join("\n  ")}`);
    if (real) {
      const key = process.env.ANTHROPIC_API_KEY?.trim();
      if (!key) throw new Error("ANSWER_LATENCY_REAL=1 needs ANTHROPIC_API_KEY");
      const client = createAnswerClient(key);
      answer = (question, ctx, options) => answerQuestion(question, ctx, { ...options, client, maxSearches: searchCap });
    } else {
      answer = fakeAnswerer;
    }
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    env.localModelPath = `${MODELS_DIR}/`;
    tts = await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, { dtype: KOKORO_CPU_DTYPE, device: "cpu" });
    stt = await loadMoonshine({ device: "cpu" });
    // Warm both models once, as the player does at the Ask tap.
    const warm = await speak(tts, "Warm up.");
    await stt.transcribe(warm.samples, warm.sampleRate);
  });

  afterAll(async () => {
    await stt?.dispose();
  });

  it("measures every question and reports the median", async () => {
    const cue = decodeWav(await buildCue("bell", false).arrayBuffer());
    const endCueMs = Math.round((cue.samples.length / cue.sampleRate) * 1000);
    const rows: LatencyRow[] = [];
    for (const question of LATENCY_QUESTIONS) {
      const clip = await speak(tts, question.text);
      rows.push(
        await measureAnswerLatency({
          question,
          endCueMs,
          now: () => Math.round(performance.now()),
          transcribe: () => stt.transcribe(clip.samples, clip.sampleRate),
          answer: (text, { onText }) => answer(text || question.text, question.context, { onText }),
          render: async (sentence) => {
            for await (const chunk of renderBySentence(tts, sentence, VOICE, 1)) void chunk;
          },
        }),
      );
    }
    const summary = summarizeLatency(rows, { searchCap });
    console.log(`\nAnswer latency (${real ? "real Claude answers" : "stand-in answers: on-device steps only"}), CPU in Node:\n${formatLatency(rows, summary)}`);
    await mkdir("bench-results", { recursive: true });
    await writeFile(
      "bench-results/answer-latency.json",
      JSON.stringify({ mode: real ? "real" : "stand-in", searchCap, endCueMs, summary, rows }, null, 2),
    );

    expect(rows).toHaveLength(20);
    expect(summary.failed, "every question answered").toBe(0);
    for (const row of rows) expect(row.heard.length, `${row.id} transcribed`).toBeGreaterThan(0);
    if (real) {
      expect(summary.overCap, "searches over MAX_SEARCHES_PER_ANSWER").toBe(0);
      expect(summary.uncited, "answers without a source").toBe(0);
      expect(summary.medianMs!, "median end of question to first answer audio").toBeLessThan(5000);
    }
  });
});
