// The privacy promise about questions (polish iteration 7): "Impartly does not keep your
// questions or the answers. It counts how many questions you asked each day." These tests
// fail if the answer route ever hands the question or the answer to anything but the
// answerer: not to the database steps, not to a log line.
import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AnswerContext } from "../answer/types";
import { handleAnswer, type AnswerRouteDeps } from "./answer";

const ORIGIN = "http://localhost:3000";
const ID = "11111111-1111-4111-8111-111111111111";
const QUESTION = "who led the larkspur round zq7";
const ANSWER = "Fernhill Capital led it xw9.";
const CTX: AnswerContext = { source: "The Invented Ledger", subject: "Larkspur raises", summary: "Larkspur raised $40 million." };

const post = (body: unknown) =>
  new NextRequest(`${ORIGIN}/api/answer`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify(body),
  });

afterEach(() => vi.restoreAllMocks());

describe("questions and answers are not kept", () => {
  it("only the answerer sees the question; the database steps and the logs never see it or the answer", async () => {
    const seen: unknown[] = [];
    const deps: AnswerRouteDeps = {
      getUser: async () => ({ id: "user-1" }),
      newsletter: async (_request, ...args) => {
        seen.push(args);
        return CTX;
      },
      takeAnswer: async (...args) => {
        seen.push(args);
        return { allowed: true, used: 1 };
      },
      answerer: () => async (question, _ctx, opts) => {
        expect(question).toBe(QUESTION);
        opts.onText?.(ANSWER);
        return { text: ANSWER, sources: [], searches: 0 };
      },
    };
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));

    const response = await handleAnswer(post({ question: QUESTION, newsletterId: ID }), deps);
    const body = await response.text();
    expect(body).toContain("xw9"); // the answer reached the listener

    const handedOn = JSON.stringify(seen);
    expect(handedOn).not.toContain("zq7");
    expect(handedOn).not.toContain("xw9");
    const logged = JSON.stringify(logs.flatMap((spy) => spy.mock.calls));
    expect(logged).not.toContain("zq7");
    expect(logged).not.toContain("xw9");
  });

  it("the real database steps for an answer only read, and the daily count gets the user and the caps", () => {
    // lib/routes/deps.ts answerRouteDeps: the newsletter is read; the only write is
    // answer_take(p_user_id, p_cap, p_total_cap), the counts per day.
    const source = readFileSync(path.join(__dirname, "deps.ts"), "utf8");
    const start = source.indexOf("export function answerRouteDeps");
    const end = source.indexOf("\nexport ", start + 1);
    const answerDeps = source.slice(start, end === -1 ? undefined : end);
    expect(answerDeps.length).toBeGreaterThan(500);
    expect(answerDeps).not.toMatch(/\.(insert|upsert|update|delete)\(/);
    // Database functions are called as adminRpc(client)("name", { ... }) or client.rpc("name", { ... }).
    const rpcs = [...answerDeps.matchAll(/(?:Rpc\((?:[^()]|\([^()]*\))*\)|\.rpc)\("([a-z_]+)",\s*\{([^}]*)\}/g)].map((m) => [m[1], m[2].replace(/\s+/g, " ").trim()]);
    expect(rpcs).toEqual([["answer_take", "p_user_id: userId, p_cap: cap, p_total_cap: totalCap"]]);
    expect(answerDeps).not.toMatch(/console\./);
  });
});
