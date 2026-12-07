// UI tests only: a stand-in for the Claude provider, switched on by the same flag as the
// stand-in renderer (IMPARTLY_E2E_FAKE_RENDER=1) and ignored on Vercel, so the UI tests
// never call a paid API. It streams two sentences and cites the newsletter.
import type { Answerer } from "./types";

export function fakeAnswerEnabled(env: Record<string, string | undefined>): boolean {
  return env.IMPARTLY_E2E_FAKE_RENDER === "1" && !env.VERCEL;
}

export const fakeAnswerer: Answerer = async (question, ctx, { onText }) => {
  const parts = [`This is a stand-in answer about ${ctx.source}. `, "It came from the newsletter."];
  for (const part of parts) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    onText?.(part);
  }
  return { text: parts.join("").trim(), sources: [{ kind: "newsletter", title: ctx.source }], searches: 0 };
};
