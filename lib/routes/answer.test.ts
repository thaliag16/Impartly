// POST /api/answer: signed-in, same-origin, one question about one of the user's own
// newsletters; streams the answer as NDJSON. Fake dependencies: no network, no cost.
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import type { AnswerContext, AnswerResult } from "../answer/types";
import { handleAnswer, type AnswerRouteDeps } from "./answer";

const ORIGIN = "http://localhost:3000";
const ID = "11111111-1111-4111-8111-111111111111";
const CTX: AnswerContext = { source: "The Invented Ledger", subject: "Larkspur raises", summary: "Larkspur raised $40 million." };

const post = (body: unknown, headers: Record<string, string> = { origin: ORIGIN }) =>
  new NextRequest(`${ORIGIN}/api/answer`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

function deps(over: Partial<AnswerRouteDeps> = {}) {
  const asked: { question: string; ctx: AnswerContext; userId?: string }[] = [];
  const taken: string[] = [];
  const d: AnswerRouteDeps = {
    getUser: async () => ({ id: "user-1" }),
    takeAnswer: async (userId) => {
      taken.push(userId);
      return { allowed: true, used: taken.length };
    },
    newsletter: async (_req, _user, id) => (id === ID ? CTX : null),
    answerer: () => async (question, ctx, opts) => {
      asked.push({ question, ctx });
      opts.onText?.("Forty ");
      opts.onText?.("million.");
      const result: AnswerResult = { text: "Forty million.", sources: [{ kind: "newsletter", title: ctx.source }], searches: 0 };
      return result;
    },
    ...over,
  };
  return { d, asked, taken };
}

const lines = async (res: Response) =>
  (await res.text())
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

describe("handleAnswer", () => {
  it("refuses a cross-site request", async () => {
    const res = await handleAnswer(post({ question: "How much?", newsletterId: ID }, { origin: "https://evil.example" }), deps().d);
    expect(res.status).toBe(403);
  });

  it("refuses a signed-out request", async () => {
    const res = await handleAnswer(post({ question: "How much?", newsletterId: ID }), deps({ getUser: async () => null }).d);
    expect(res.status).toBe(401);
  });

  it("refuses a bad body, a bad question or a bad id without calling the model", async () => {
    const { d, asked } = deps();
    for (const body of ["not json", { question: "", newsletterId: ID }, { question: "a".repeat(501), newsletterId: ID }, { question: "How much?", newsletterId: "nope" }]) {
      expect((await handleAnswer(post(body), d)).status).toBe(400);
    }
    expect(asked).toEqual([]);
  });

  it("answers only about the user's own newsletter (404 otherwise)", async () => {
    const { d, asked } = deps();
    const res = await handleAnswer(post({ question: "How much?", newsletterId: "22222222-2222-4222-8222-222222222222" }), d);
    expect(res.status).toBe(404);
    expect(asked).toEqual([]);
  });

  it("says when answers are not configured (no key) instead of failing", async () => {
    const res = await handleAnswer(post({ question: "How much?", newsletterId: ID }), deps({ answerer: () => null }).d);
    expect(res.status).toBe(503);
  });

  it("streams the text, then the sources and search count, uncached", async () => {
    const { d, asked } = deps();
    const res = await handleAnswer(post({ question: "  How much?  ", newsletterId: ID.toUpperCase() }), d);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await lines(res)).toEqual([
      { type: "text", text: "Forty " },
      { type: "text", text: "million." },
      { type: "done", sources: [{ kind: "newsletter", title: "The Invented Ledger" }], searches: 0 },
    ]);
    expect(asked).toEqual([{ question: "How much?", ctx: CTX }]);
  });

  it("ends the stream with a plain error line when the model fails, without its message", async () => {
    const { d } = deps({
      answerer: () => async () => {
        throw new Error("secret upstream detail");
      },
    });
    const res = await handleAnswer(post({ question: "How much?", newsletterId: ID }), d);
    const out = await lines(res);
    expect(out).toEqual([{ type: "error", message: "Could not answer that. Try again." }]);
  });
});

describe("the daily answer cap (run 47: a cost guard)", () => {
  it("takes one answer from today's allowance for a valid question about the user's own newsletter", async () => {
    const { d, taken } = deps();
    const res = await handleAnswer(post({ question: "How much?", newsletterId: ID }), d);
    expect(res.status).toBe(200);
    await res.text();
    expect(taken).toEqual(["user-1"]);
  });

  it("counts nothing for a bad request, a newsletter that is not theirs, or answers not set up", async () => {
    for (const [body, over] of [
      [{ question: "", newsletterId: ID }, {}],
      [{ question: "How much?", newsletterId: "22222222-2222-4222-8222-222222222222" }, {}],
      [{ question: "How much?", newsletterId: ID }, { answerer: () => null }],
    ] as const) {
      const { d, taken } = deps(over);
      await handleAnswer(post(body), d);
      expect(taken).toEqual([]);
    }
  });

  it("past today's cap: 429 daily_limit, and the model is never asked", async () => {
    const { d, asked } = deps({ takeAnswer: async () => ({ allowed: false, used: 10 }) });
    const res = await handleAnswer(post({ question: "How much?", newsletterId: ID }), d);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "daily_limit" });
    expect(asked).toEqual([]);
  });

  it("if the allowance cannot be checked, it refuses (fails closed) without asking the model", async () => {
    const { d, asked } = deps({ takeAnswer: async () => Promise.reject(new Error("db down")) });
    const res = await handleAnswer(post({ question: "How much?", newsletterId: ID }), d);
    expect(res.status).toBe(500);
    expect(asked).toEqual([]);
  });
});
