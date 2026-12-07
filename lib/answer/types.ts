// Shared shapes for spoken answers (Phase 3). No vendor types here: the provider module
// (lib/answer/claude.ts) is the only place that knows the model or its SDK.

/** The newsletter a question is about: the user's own issue, loaded under RLS. */
export interface AnswerContext {
  source: string;
  subject: string;
  summary: string;
}

/** Where a fact in the answer came from. */
export type AnswerSource = { kind: "newsletter"; title: string } | { kind: "web"; title: string; url: string };

export interface AnswerResult {
  text: string;
  sources: AnswerSource[];
  /** Web searches the answer used; never more than MAX_SEARCHES_PER_ANSWER. */
  searches: number;
}

export interface AnswerOptions {
  /** Each piece of text as it arrives, for speaking the first sentence early. */
  onText?: (text: string) => void;
  signal?: AbortSignal;
}

export type Answerer = (question: string, ctx: AnswerContext, options: AnswerOptions) => Promise<AnswerResult>;

/** One line of the /api/answer stream (NDJSON). */
export type AnswerEvent =
  | { type: "text"; text: string }
  | { type: "done"; sources: AnswerSource[]; searches: number }
  | { type: "error"; message: string };
