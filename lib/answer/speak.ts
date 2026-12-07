// From a streamed answer to sound (Phase 3): sentences are cut from the text as it
// arrives and rendered one ahead while the previous one plays, so the first sentence can
// be heard before the answer has finished arriving.
import type { AudioClip } from "../briefing/render-ahead";
import { splitSentences } from "../speech/sentences";
import type { AnswerSource } from "./types";

/** A sentence end (. ! or ?, then closing quotes or brackets) followed by whitespace. */
const BREAK = /[.!?]+["'”’)\]]*\s/g;

// shortFirst (run 43): the first audio waits on rendering the first piece, so a long first
// sentence is spoken in two: its opening words (3 to 8, up to a comma, or cut before a
// joining word such as "in" or "because"), then the rest. A first sentence of 8 words or
// fewer, or one with no natural break, stays whole. Only the first sentence is split.
const MIN_FIRST_WORDS = 3;
const MAX_FIRST_WORDS = 8;
const JOINING = new Set(
  "and but or because so about with for that which who when after before since while in on at from by to of than".split(" "),
);

/** Where to cut the first piece: null to wait for more text, -1 for no cut. */
function firstCut(pending: string, final: boolean): number | null {
  BREAK.lastIndex = 0;
  const end = BREAK.exec(pending);
  BREAK.lastIndex = 0;
  const complete = end !== null || final;
  const sentence = end ? pending.slice(0, end.index + end[0].length) : pending;
  const words = [...sentence.matchAll(/\S+(?:\s+|$)/g)].filter((w) => complete || /\s$/.test(w[0]));
  if (words.length <= MAX_FIRST_WORDS) return complete ? -1 : null;
  for (let i = MIN_FIRST_WORDS - 1; i < MAX_FIRST_WORDS; i += 1) {
    if (/[,;:]$/.test(words[i][0].trim())) return words[i].index + words[i][0].trimEnd().length;
  }
  for (let i = MIN_FIRST_WORDS; i < MAX_FIRST_WORDS; i += 1) {
    if (JOINING.has(words[i][0].trim().toLowerCase())) return words[i].index;
  }
  return -1;
}

export function createSentenceFeed(onSentence: (sentence: string) => void, options: { shortFirst?: boolean } = {}) {
  let buffer = "";
  let firstDone = !options.shortFirst;
  const takeFirst = (final: boolean) => {
    if (firstDone) return true;
    const cut = firstCut(buffer, final);
    if (cut === null) return false;
    firstDone = true;
    if (cut > 0) {
      onSentence(buffer.slice(0, cut).trim());
      buffer = buffer.slice(cut).trimStart();
    }
    return true;
  };
  return {
    push(text: string) {
      buffer += text;
      if (!takeFirst(false)) return;
      let end = -1;
      for (const match of buffer.matchAll(BREAK)) end = match.index + match[0].length;
      if (end < 0) return;
      const complete = buffer.slice(0, end);
      buffer = buffer.slice(end);
      splitSentences(complete).forEach(onSentence);
    },
    end() {
      takeFirst(true);
      splitSentences(buffer).forEach(onSentence);
      buffer = "";
    },
  };
}

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "a website";
  }
};

/** "Source: X." or "Sources: X, Y and Z." (at most three named), or "" with none. */
export function sourcesSentence(sources: readonly AnswerSource[]): string {
  const names = [...new Set(sources.map((s) => (s.kind === "web" ? host(s.url) : s.title)))];
  if (names.length === 0) return "";
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  const list = more > 0 ? `${shown.join(", ")} and ${more} more` : shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
  return `${names.length === 1 ? "Source" : "Sources"}: ${list}.`;
}

/** The newsletter a question is about: the one being read, else the next, else the last. */
export function answerTargetItem(sentences: readonly { itemId: string | null }[], index: number): string | null {
  for (let i = Math.max(index, 0); i < sentences.length; i++) if (sentences[i].itemId) return sentences[i].itemId;
  for (let i = Math.min(index, sentences.length - 1); i >= 0; i--) if (sentences[i].itemId) return sentences[i].itemId;
  return null;
}

/** Renders each pushed sentence in order (one after another) and plays them in order. */
export function createSpeechQueue(deps: {
  render: (text: string) => Promise<AudioClip>;
  play: (clip: AudioClip) => Promise<void>;
  onFirstPlay?: () => void;
}) {
  const clips: Promise<AudioClip>[] = [];
  let rendering: Promise<unknown> = Promise.resolve();
  let closed = false;
  let wake: (() => void) | null = null;
  const nudge = () => {
    wake?.();
    wake = null;
  };

  const done = (async () => {
    let played = 0;
    for (let i = 0; ; i++) {
      while (i >= clips.length && !closed) await new Promise<void>((resolve) => (wake = resolve));
      if (i >= clips.length) return played;
      const clip = await clips[i];
      if (played === 0) deps.onFirstPlay?.();
      await deps.play(clip);
      played += 1;
    }
  })();
  done.catch(() => undefined); // the caller awaits it; this only stops an unhandled warning

  return {
    push(text: string) {
      if (closed || !text.trim()) return;
      const clip = rendering.then(() => deps.render(text));
      rendering = clip.catch(() => undefined);
      clips.push(clip);
      nudge();
    },
    close() {
      closed = true;
      nudge();
    },
    done,
  };
}
