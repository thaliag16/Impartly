// Getting from a streamed answer to sound (Phase 3): reading the /api/answer stream,
// cutting the text into sentences as it arrives, the spoken sources line, which
// newsletter a question is about, and the queue that renders ahead while it plays.
import { describe, expect, it } from "vitest";
import { lazyRender } from "../briefing/render-path";
import { AnswerFetchError, fetchAnswer } from "./client";
import { answerTargetItem, createSentenceFeed, createSpeechQueue, sourcesSentence } from "./speak";

function streamResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(c) {
        for (const chunk of chunks) c.enqueue(encoder.encode(chunk));
        c.close();
      },
    }),
    { status, headers: { "content-type": "application/x-ndjson" } },
  );
}

describe("fetchAnswer", () => {
  it("posts the question and newsletter, streams text and returns the sources, even when lines split across chunks", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return streamResponse(['{"type":"text","text":"Forty "}\n{"type":"te', 'xt","text":"million."}\n', '{"type":"done","sources":[{"kind":"newsletter","title":"Ledger"}],"searches":0}\n']);
    }) as unknown as typeof globalThis.fetch;
    const texts: string[] = [];
    const result = await fetchAnswer({ question: "How much?", newsletterId: "n1", fetch, onText: (t) => texts.push(t) });
    expect(texts).toEqual(["Forty ", "million."]);
    expect(result).toEqual({ text: "Forty million.", sources: [{ kind: "newsletter", title: "Ledger" }], searches: 0 });
    expect(seen[0].url).toBe("/api/answer");
    expect(seen[0].init.method).toBe("POST");
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ question: "How much?", newsletterId: "n1" });
  });

  it("says when answers are not set up, and fails on an error line or a stream with no end", async () => {
    const respond = (r: Response) => (async () => r) as unknown as typeof globalThis.fetch;
    await expect(fetchAnswer({ question: "q", newsletterId: "n", fetch: respond(new Response("{}", { status: 503 })) })).rejects.toMatchObject({ kind: "not_configured" });
    await expect(fetchAnswer({ question: "q", newsletterId: "n", fetch: respond(new Response("{}", { status: 429 })) })).rejects.toMatchObject({ kind: "daily_limit" });
    await expect(fetchAnswer({ question: "q", newsletterId: "n", fetch: respond(new Response("{}", { status: 500 })) })).rejects.toBeInstanceOf(AnswerFetchError);
    await expect(fetchAnswer({ question: "q", newsletterId: "n", fetch: respond(streamResponse(['{"type":"error","message":"x"}\n'])) })).rejects.toMatchObject({ kind: "failed" });
    await expect(fetchAnswer({ question: "q", newsletterId: "n", fetch: respond(streamResponse(['{"type":"text","text":"half'])) })).rejects.toMatchObject({ kind: "failed" });
  });
});

describe("createSentenceFeed", () => {
  it("hands over each sentence as soon as it is complete, and the rest at the end", () => {
    const out: string[] = [];
    const feed = createSentenceFeed((s) => out.push(s));
    feed.push("Fernhill Capital led ");
    expect(out).toEqual([]);
    feed.push("it. The round was 4.5 times ");
    expect(out).toEqual(["Fernhill Capital led it."]);
    feed.push("the last one. And");
    expect(out).toEqual(["Fernhill Capital led it.", "The round was 4.5 times the last one."]);
    feed.push(" that is all");
    feed.end();
    expect(out).toEqual(["Fernhill Capital led it.", "The round was 4.5 times the last one.", "And that is all"]);
  });
});

describe("createSentenceFeed with shortFirst (run 43: the first audio comes sooner)", () => {
  const run = (pieces: string[]) => {
    const out: { text: string; after: number }[] = [];
    let pushed = 0;
    const feed = createSentenceFeed((text) => out.push({ text, after: pushed }), { shortFirst: true });
    for (const piece of pieces) {
      pushed += 1;
      feed.push(piece);
    }
    pushed += 1;
    feed.end();
    return out;
  };

  it("speaks a long first sentence's opening words on their own, cut before a joining word, as soon as they arrive", () => {
    const out = run(["Larkspur Robotics raised 40 million dollars in a round ", "led by Fernhill Capital last spring. ", "It builds robots."]);
    expect(out.map((o) => o.text)).toEqual([
      "Larkspur Robotics raised 40 million dollars",
      "in a round led by Fernhill Capital last spring.",
      "It builds robots.",
    ]);
    expect(out[0].after).toBe(1);
  });

  it("cuts at a comma when there is one in the opening words", () => {
    const out = run(["For most home bakers, a starter kept at room temperature needs feeding twice a day."]);
    expect(out.map((o) => o.text)).toEqual(["For most home bakers,", "a starter kept at room temperature needs feeding twice a day."]);
  });

  it("splits the stand-in's first sentence too", () => {
    const out = run(["This is a stand-in answer about The Invented Ledger. ", "It came from the newsletter."]);
    expect(out.map((o) => o.text)).toEqual(["This is a stand-in answer", "about The Invented Ledger.", "It came from the newsletter."]);
  });

  it("leaves a short first sentence whole, one with no natural break whole, and splits only the first sentence", () => {
    expect(run(["Fernhill Capital led it. The round was led by a firm in Boston, with others."]).map((o) => o.text)).toEqual([
      "Fernhill Capital led it.",
      "The round was led by a firm in Boston, with others.",
    ]);
    expect(run(["Larkspur Robotics builds very small warehouse robots designed mainly near Portland today."]).map((o) => o.text)).toEqual([
      "Larkspur Robotics builds very small warehouse robots designed mainly near Portland today.",
    ]);
  });

  it("splits a long answer that ends without a full stop", () => {
    expect(run(["Larkspur Robotics raised forty million dollars in a round"]).map((o) => o.text)).toEqual([
      "Larkspur Robotics raised forty million dollars",
      "in a round",
    ]);
  });
});

describe("sourcesSentence", () => {
  it("names where the answer came from, briefly, in words that read aloud", () => {
    expect(sourcesSentence([])).toBe("");
    expect(sourcesSentence([{ kind: "newsletter", title: "The Invented Ledger" }])).toBe("Source: The Invented Ledger.");
    expect(
      sourcesSentence([
        { kind: "newsletter", title: "The Invented Ledger" },
        { kind: "web", title: "Round closes", url: "https://www.news.example/a" },
      ]),
    ).toBe("Sources: The Invented Ledger and news.example.");
    expect(
      sourcesSentence([
        { kind: "web", title: "a", url: "https://a.example/1" },
        { kind: "web", title: "b", url: "https://b.example/1" },
        { kind: "web", title: "c", url: "https://c.example/1" },
        { kind: "web", title: "d", url: "https://d.example/1" },
      ]),
    ).toBe("Sources: a.example, b.example, c.example and 1 more.");
  });
});

describe("answerTargetItem", () => {
  const s = (itemId: string | null) => ({ itemId });
  it("is the newsletter being read, else the next one, else the last one", () => {
    const sentences = [s(null), s("a"), s("a"), s(null), s("b"), s(null)];
    expect(answerTargetItem(sentences, 2)).toBe("a");
    expect(answerTargetItem(sentences, 0)).toBe("a");
    expect(answerTargetItem(sentences, 3)).toBe("b");
    expect(answerTargetItem(sentences, 5)).toBe("b");
    expect(answerTargetItem([s(null)], 0)).toBeNull();
  });
});

describe("createSpeechQueue", () => {
  it("renders ahead while playing, plays in order, skips empty text and ends after close", async () => {
    const log: string[] = [];
    const plays: ((v?: unknown) => void)[] = [];
    const queue = createSpeechQueue({
      render: async (text) => {
        log.push(`render ${text}`);
        return { samples: new Float32Array(1), sampleRate: 24_000 };
      },
      play: () =>
        new Promise<void>((resolve) => {
          log.push(`play ${log.filter((l) => l.startsWith("play")).length + 1}`);
          plays.push(resolve);
        }),
      onFirstPlay: () => log.push("first"),
    });
    queue.push("One.");
    queue.push("");
    queue.push("Two.");
    queue.close();
    await new Promise((r) => setTimeout(r, 0));
    // The second sentence renders while the first is still playing (play 1 not finished).
    expect(log.slice(0, 3)).toEqual(["render One.", "first", "play 1"]);
    expect(log).toContain("render Two.");
    expect(log).not.toContain("play 2");
    plays[0]();
    await new Promise((r) => setTimeout(r, 0));
    expect(log.at(-1)).toBe("play 2");
    plays[1]();
    await expect(queue.done).resolves.toBe(2);
  });

  it("rejects when a sentence cannot be rendered", async () => {
    const queue = createSpeechQueue({
      render: async () => {
        throw new Error("no model");
      },
      play: async () => undefined,
    });
    queue.push("One.");
    queue.close();
    await expect(queue.done).rejects.toThrow("no model");
  });

  it("ends at once with nothing to say", async () => {
    const queue = createSpeechQueue({ render: async () => ({ samples: new Float32Array(1), sampleRate: 1 }), play: async () => undefined });
    queue.close();
    await expect(queue.done).resolves.toBe(0);
  });
});

describe("lazyRender.warm", () => {
  it("starts preparing without rendering, and a later render reuses it", async () => {
    let prepares = 0;
    const lazy = lazyRender(async () => {
      prepares += 1;
      return async () => ({ clip: { samples: new Float32Array(1), sampleRate: 1 }, seconds: 0 });
    });
    await lazy.warm();
    expect(prepares).toBe(1);
    await lazy.render("Hi.", "af_heart", 1);
    expect(prepares).toBe(1);
  });
});
