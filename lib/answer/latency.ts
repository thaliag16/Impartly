// The latency harness for GOAL.md Phase 3: time from the end of a spoken question to the
// first answer audio, per question, and the median over the 20 test questions.
//
// What one measurement adds up, in the order the player does it (app/listen/player-view.tsx):
//   quietMs          the recorder stops after this much quiet (END_OF_SPEECH.silenceMs)
//   endCueMs         the end Bell plays before transcription starts
//   transcribeMs     Moonshine turns the clip into text
//   firstSentenceMs  /api/answer streams until the first piece the player speaks: the first
//                    sentence, or its opening words if it is long (shortFirst, run 43)
//   renderMs         Kokoro renders that first piece; playback starts right after
// The render is timed on its own after the stream, because on the phone it starts the
// moment the first sentence arrives, and the rest of the stream is network time.
import { END_OF_SPEECH } from "../speech/end-of-speech";
import type { LatencyQuestion } from "./latency-questions";
import { createSentenceFeed } from "./speak";
import type { AnswerResult } from "./types";

export const LATENCY_TARGET_MS = 5000;

export type LatencyRow = {
  id: string;
  heard: string;
  quietMs: number;
  endCueMs: number;
  transcribeMs: number;
  firstSentenceMs: number;
  renderMs: number;
  /** End of question to first answer audio; null when the question failed. */
  totalMs: number | null;
  searches: number;
  sources: number;
  error: string | null;
};

export async function measureAnswerLatency(deps: {
  question: LatencyQuestion;
  endCueMs: number;
  now: () => number;
  transcribe: (question: LatencyQuestion) => Promise<string>;
  answer: (text: string, options: { onText: (text: string) => void }) => Promise<AnswerResult>;
  render: (sentence: string) => Promise<void>;
}): Promise<LatencyRow> {
  const { question, endCueMs, now } = deps;
  const row: LatencyRow = {
    id: question.id,
    heard: "",
    quietMs: END_OF_SPEECH.silenceMs,
    endCueMs,
    transcribeMs: 0,
    firstSentenceMs: 0,
    renderMs: 0,
    totalMs: null,
    searches: 0,
    sources: 0,
    error: null,
  };
  try {
    let start = now();
    row.heard = (await deps.transcribe(question)).trim();
    row.transcribeMs = now() - start;

    let first: string | null = null;
    start = now();
    const feed = createSentenceFeed((sentence) => {
      if (first !== null) return;
      first = sentence;
      row.firstSentenceMs = now() - start;
    }, { shortFirst: true });
    const result = await deps.answer(row.heard, { onText: (text) => feed.push(text) });
    feed.end();
    row.searches = result.searches;
    row.sources = result.sources.length;
    if (first === null) throw new Error("empty answer");

    start = now();
    await deps.render(first);
    row.renderMs = now() - start;
    row.totalMs = row.quietMs + row.endCueMs + row.transcribeMs + row.firstSentenceMs + row.renderMs;
  } catch (error) {
    row.totalMs = null;
    row.error = error instanceof Error ? error.message : String(error);
  }
  return row;
}

export type LatencySummary = {
  count: number;
  failed: number;
  medianMs: number | null;
  maxMs: number | null;
  overCap: number;
  uncited: number;
  pass: boolean;
};

export function summarizeLatency(rows: readonly LatencyRow[], options: { searchCap: number; expected?: number }): LatencySummary {
  const totals = rows.flatMap((row) => (row.totalMs === null ? [] : [row.totalMs])).sort((a, b) => a - b);
  const mid = totals.length >> 1;
  const medianMs = totals.length === 0 ? null : totals.length % 2 ? totals[mid] : (totals[mid - 1] + totals[mid]) / 2;
  const failed = rows.length - totals.length;
  const overCap = rows.filter((row) => row.searches > options.searchCap).length;
  const uncited = rows.filter((row) => row.error === null && row.sources === 0).length;
  return {
    count: rows.length,
    failed,
    medianMs,
    maxMs: totals.length ? totals[totals.length - 1] : null,
    overCap,
    uncited,
    pass:
      rows.length === (options.expected ?? 20) &&
      failed === 0 &&
      overCap === 0 &&
      uncited === 0 &&
      medianMs !== null &&
      medianMs < LATENCY_TARGET_MS,
  };
}

export function formatLatency(rows: readonly LatencyRow[], summary: LatencySummary): string {
  const pad = (value: unknown, width: number) => String(value).padStart(width);
  const lines = [
    `${"question".padEnd(22)}${pad("total", 7)}${pad("stt", 7)}${pad("first", 7)}${pad("render", 7)}${pad("search", 7)}${pad("cited", 6)}`,
    ...rows.map((row) =>
      row.totalMs === null
        ? `${row.id.padEnd(22)} failed: ${row.error}`
        : `${row.id.padEnd(22)}${pad(row.totalMs, 7)}${pad(row.transcribeMs, 7)}${pad(row.firstSentenceMs, 7)}${pad(row.renderMs, 7)}${pad(row.searches, 7)}${pad(row.sources, 6)}`,
    ),
    `Median ${summary.medianMs ?? "-"} ms, max ${summary.maxMs ?? "-"} ms over ${summary.count} questions (${summary.failed} failed, ${summary.overCap} over the search cap, ${summary.uncited} uncited); target under ${LATENCY_TARGET_MS} ms: ${summary.pass ? "pass" : "not met"}.`,
    `Every row includes ${END_OF_SPEECH.silenceMs} ms of quiet before recording stops and the end cue.`,
  ];
  return lines.join("\n");
}
