// The browser's side of /api/answer: posts one question and reads the NDJSON stream
// (lib/answer/types.ts AnswerEvent), handing over text as it arrives.
import type { AnswerEvent, AnswerResult } from "./types";

export class AnswerFetchError extends Error {
  constructor(readonly kind: "not_configured" | "daily_limit" | "failed") {
    super(
      kind === "not_configured" ? "Answers are not set up" : kind === "daily_limit" ? "Today's answers are used up" : "Could not answer that",
    );
    this.name = "AnswerFetchError";
  }
}

export async function fetchAnswer(options: {
  question: string;
  newsletterId: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  onText?: (text: string) => void;
}): Promise<AnswerResult> {
  const doFetch = options.fetch ?? fetch;
  const response = await doFetch("/api/answer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question: options.question, newsletterId: options.newsletterId }),
    signal: options.signal,
  }).catch(() => null);
  if (!response) throw new AnswerFetchError("failed");
  if (response.status === 503) throw new AnswerFetchError("not_configured");
  if (response.status === 429) throw new AnswerFetchError("daily_limit");
  if (!response.ok || !response.body) throw new AnswerFetchError("failed");

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let text = "";
  const handle = (line: string): AnswerResult | null => {
    if (!line.trim()) return null;
    let event: AnswerEvent;
    try {
      event = JSON.parse(line) as AnswerEvent;
    } catch {
      throw new AnswerFetchError("failed");
    }
    if (event.type === "text") {
      text += event.text;
      options.onText?.(event.text);
      return null;
    }
    if (event.type === "done") return { text: text.trim(), sources: event.sources ?? [], searches: event.searches ?? 0 };
    throw new AnswerFetchError("failed");
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      const result = handle(line);
      if (result) return result;
    }
  }
  const last = handle(buffer);
  if (last) return last;
  throw new AnswerFetchError("failed"); // the stream ended without "done"
}
