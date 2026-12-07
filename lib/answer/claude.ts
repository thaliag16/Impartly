// The answer provider: the only module that names the answer model or calls the Claude
// API (CLAUDE.md). One streamed request with web search as the only tool, capped by its
// own max_uses at MAX_SEARCHES_PER_ANSWER. No tool can write, send or delete.
import Anthropic from "@anthropic-ai/sdk";
import { buildAnswerParams } from "./prompt";
import type { AnswerContext, AnswerOptions, AnswerResult, AnswerSource } from "./types";

/** The smallest current model: answers must start fast and cost little (PROGRESS.md, run 35). */
export const ANSWER_MODEL = "claude-haiku-5-5";
/** A spoken answer is a few sentences; this also bounds the cost of one answer. */
export const ANSWER_MAX_TOKENS = 600;

interface AnswerStream {
  on(event: "text", listener: (text: string) => void): unknown;
  finalMessage(): Promise<Anthropic.Message>;
}

/** The part of the SDK client used here (a fake in tests). */
export interface AnswerClient {
  messages: {
    stream(params: Anthropic.MessageStreamParams, options?: { signal?: AbortSignal }): AnswerStream;
  };
}

export function createAnswerClient(apiKey: string): AnswerClient {
  return new Anthropic({ apiKey, maxRetries: 1 });
}

export async function answerQuestion(
  question: string,
  ctx: AnswerContext,
  options: AnswerOptions & { client: AnswerClient; maxSearches: number },
): Promise<AnswerResult> {
  const { client, maxSearches, onText, signal } = options;
  const { system, messages } = buildAnswerParams(question, ctx);
  const params: Anthropic.MessageStreamParams = {
    model: ANSWER_MODEL,
    max_tokens: ANSWER_MAX_TOKENS,
    system,
    messages,
    ...(maxSearches > 0 ? { tools: [{ type: "web_search_20260209" as const, name: "web_search" as const, max_uses: maxSearches }] } : {}),
  };
  const stream = client.messages.stream(params, { signal });
  if (onText) stream.on("text", onText);
  const message = await stream.finalMessage();

  const toolCalls = message.content.filter((b) => b.type === "server_tool_use" && b.name === "web_search").length;
  const searches = Math.max(toolCalls, message.usage?.server_tool_use?.web_search_requests ?? 0);
  if (searches > maxSearches) throw new Error(`answer went over the search limit (${searches} > ${maxSearches})`);

  let text = "";
  const sources: AnswerSource[] = [];
  const seen = new Set<string>();
  const add = (source: AnswerSource) => {
    const key = source.kind === "web" ? source.url : `newsletter:${source.title}`;
    if (!seen.has(key)) {
      seen.add(key);
      sources.push(source);
    }
  };
  for (const block of message.content) {
    if (block.type !== "text") continue;
    text += block.text;
    for (const c of block.citations ?? []) {
      if (c.type === "char_location") add({ kind: "newsletter", title: ctx.source });
      else if (c.type === "web_search_result_location") add({ kind: "web", title: c.title || new URL(c.url).hostname, url: c.url });
    }
  }
  return { text: text.trim(), sources, searches };
}
