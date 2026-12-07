// POST /api/answer (Phase 3): one spoken question about one of the signed-in user's own
// newsletters. Same-origin only. The newsletter is read under RLS with the user's session,
// so nobody can ask about someone else's issue. The answer streams back as NDJSON
// (lib/answer/types.ts AnswerEvent) so the player can speak the first sentence early.
import type { NextRequest } from "next/server";
import { isSameOriginPost } from "../auth/access";
import { parseQuestion } from "../answer/prompt";
import type { AnswerContext, AnswerEvent, Answerer } from "../answer/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FAILED = "Could not answer that. Try again.";

export interface AnswerRouteDeps {
  getUser(request: NextRequest): Promise<{ id: string } | null>;
  /** The user's own newsletter and its summary, or null (not theirs, or not found). */
  newsletter(request: NextRequest, userId: string, newsletterId: string): Promise<AnswerContext | null>;
  /** Null when answers are not configured (no API key). */
  answerer(): Answerer | null;
  /** Counts one answer against today's allowance (UTC); allowed is false past the cap. */
  takeAnswer(userId: string): Promise<{ allowed: boolean; used: number }>;
}

const json = (body: unknown, status: number) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function handleAnswer(request: NextRequest, deps: AnswerRouteDeps): Promise<Response> {
  if (!isSameOriginPost(request)) return json({ error: "cross-site request refused" }, 403);
  const user = await deps.getUser(request).catch(() => null);
  if (!user) return json({ error: "sign in required" }, 401);

  let body: { question?: unknown; newsletterId?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid request" }, 400);
  }
  const question = parseQuestion(body?.question);
  const id = typeof body?.newsletterId === "string" && UUID.test(body.newsletterId) ? body.newsletterId.toLowerCase() : null;
  if (!question || !id) return json({ error: "invalid request" }, 400);

  const answer = deps.answerer();
  if (!answer) return json({ error: "answers are not set up" }, 503);
  const ctx = await deps.newsletter(request, user.id, id).catch(() => null);
  if (!ctx) return json({ error: "not found" }, 404);
  // Run 47: a cost guard. Counted only for a question that will reach the model; if the
  // count cannot be read, refuse rather than answer without a limit.
  const allowance = await deps.takeAnswer(user.id).catch(() => null);
  if (!allowance) return json({ error: "could not check today's answers" }, 500);
  if (!allowance.allowed) return json({ error: "daily_limit" }, 429);

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: AnswerEvent) => controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      try {
        const result = await answer(question, ctx, { onText: (text) => send({ type: "text", text }), signal: request.signal });
        send({ type: "done", sources: result.sources, searches: result.searches });
      } catch {
        if (!request.signal.aborted) send({ type: "error", message: FAILED });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
