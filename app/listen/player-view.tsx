"use client";

// The player screen (Player mockup, GOAL.md 1a). It renders any sentence audio not yet
// stored (render-ahead: Kokoro in a worker, Cache Storage), lays the clips out as one file
// for one <audio> element (lib/briefing/queue.ts says why), and drives it through the
// player controller (lib/briefing/player.ts): pause and resume in place, next and previous
// newsletter, 15-second skips, the current sentence in blush, and the lock screen.
//
// The mic rule (CLAUDE.md): Ask pauses the briefing, plays the Bell start cue, opens the
// mic, then closes it, plays the Bell end cue and resumes. While the mic is open nothing
// else plays: the controller refuses every play, and the transport is disabled. Answers
// are Phase 3; for now Ask only opens and closes the mic and records nothing.
//
// The voice and speed chips link to the listening settings (/settings/listening). Stored
// clips are keyed by text, voice and speed, so a new voice or speed renders the briefing
// again, and clips this briefing no longer needs are removed after each render.
//
// Render path (lib/briefing/render-path.ts): the graphics chip (WebGPU) when the browser
// has an adapter, else the 8-bit model on WASM with 4 threads (1 when not cross-origin
// isolated), falling back in that order when a path fails to load.
//
// Render cost log (GOAL.md Phase 2): when a render rendered anything, its report (with the
// render path that ran) goes to the user's own render log (app/listen/actions.ts), which checks the briefing against the
// budget (lib/briefing/render-budget.ts). Nothing is shown for it: the outcome is only a
// data attribute on <main> ("ok", "over" or "error"; "none" when nothing was rendered),
// and a failed log never stops playback.

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { createFakeRenderer } from "../../lib/briefing/fake-renderer";
import { unlockMedia, type MediaUnlock } from "../../lib/briefing/media-unlock";
import { BRIEFING_TITLE, createPlayer, type Player, type PlayerState } from "../../lib/briefing/player";
import { buildQueue, waveformLevels, type Timeline } from "../../lib/briefing/queue";
import { deviceClassHint, renderLogInput, shouldLogRender, type LoggedRenderPath, type RenderLogOutcome } from "../../lib/briefing/render-log";
import { chooseRenderPath, fallbackPaths, lazyRender, prepareRenderer, type RenderPath, renderPathOptions, warmUpCheck, type GpuLike } from "../../lib/briefing/render-path";
import {
  cacheApiClipStore,
  memoryClipStore,
  prepareClips,
  pruneClips,
  type RenderSentence,
  type AudioClip,
} from "../../lib/briefing/render-ahead";
import type { BriefingScript } from "../../lib/briefing/script";
import { VOICE_LABELS } from "../../lib/briefing/settings";
import { createWorkerRenderer } from "../../lib/briefing/worker-renderer";
import { AnswerFetchError, fetchAnswer } from "../../lib/answer/client";
import { answerTargetItem, createSentenceFeed, createSpeechQueue, sourcesSentence } from "../../lib/answer/speak";
import { createFakeTranscriber } from "../../lib/speech/fake-transcriber";
import { encodeWav } from "../../lib/speech/wav";
import { micAudio, recordQuestion, type RecordReason } from "../../lib/speech/question-recorder";
import { createWorkerTranscriber, type WorkerTranscriber } from "../../lib/speech/worker-transcriber";
import type { LoadingStage } from "../../lib/ui/loading";
import { createTimeLeft } from "../../lib/ui/time-left";
import { BackIcon, PlayIcon } from "../ui/icons";
import { LoadingScreen } from "../ui/loading-screen";
import { micFailureNote, useMicPermission } from "./mic-permission";
import { answersOffNote, DAILY_LIMIT_NOTE, type AnswersAvailability } from "../../lib/answer/availability";
import type { BriefingVoice } from "../../lib/speech/pins";
import { buildCue } from "../spike/tone";

const BARS = 40;
const CLIP_CACHE = "impartly-briefing-audio-v1";

type BudgetState = "pending" | "none" | "ok" | "over" | "error";

type Phase =
  | { kind: "preparing"; done: number; total: number }
  | { kind: "ready" }
  | { kind: "error"; message: string };


function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// Pixel icons (GOAL.md 1a): whole-unit rects, crisp edges, text colour.
const Icon = ({ w, h, cells }: { w: number; h: number; cells: [number, number, number, number][] }) => (
  <svg className="px-icon" viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false">
    {cells.map(([x, y, cw, ch], i) => (
      <rect key={i} x={x} y={y} width={cw} height={ch} />
    ))}
  </svg>
);
const PauseIcon = () => <Icon w={6} h={7} cells={[[0, 0, 2, 7], [4, 0, 2, 7]]} />;
const PrevIcon = () => <Icon w={8} h={7} cells={[[0, 0, 1, 7], [5, 0, 1, 7], [4, 1, 1, 5], [3, 2, 1, 3], [2, 3, 1, 1], [7, 0, 1, 7], [6, 1, 1, 5]]} />;
const NextIcon = () => <Icon w={8} h={7} cells={[[7, 0, 1, 7], [2, 0, 1, 7], [3, 1, 1, 5], [4, 2, 1, 3], [5, 3, 1, 1], [0, 0, 1, 7], [1, 1, 1, 5]]} />;
const MicIcon = () => <Icon w={5} h={7} cells={[[1, 0, 3, 4], [0, 3, 1, 1], [4, 3, 1, 1], [1, 4, 3, 1], [2, 5, 1, 1], [1, 6, 3, 1]]} />;

// The Kokoro renderer, prepared on its first sentence (lib/briefing/render-path.ts): the
// graphics chip when there is one, else 8-bit WASM with 4 threads (1 when not
// cross-origin isolated); a path that fails is disposed and the next one tried. Used for
// the briefing (a reload with every clip cached starts no model) and for spoken answers.
function lazyKokoroRender(options: {
  signal: AbortSignal;
  onModelPercent?: (percent: number | undefined) => void;
  onDispose: (dispose: () => void) => void;
  onPath?: (path: RenderPath) => void;
}) {
  const { signal } = options;
  return lazyRender(async () => {
    const isolated = self.crossOriginIsolated === true;
    const gpu = (navigator as Navigator & { gpu?: GpuLike }).gpu;
    // Phones and tablets skip the graphics chip: its full-precision model crashes the tab.
    const mobile = deviceClassHint(navigator as Parameters<typeof deviceClassHint>[0] & Navigator) === "mobile";
    const first = await chooseRenderPath({ gpu, crossOriginIsolated: isolated, mobile });
    const ready = await prepareRenderer({
      paths: fallbackPaths(first, isolated),
      create: (path) => {
        const renderer = createWorkerRenderer({
          ...renderPathOptions(path),
          onEvent: (event) => {
            if (event.type === "progress" && event.stage === "model" && !signal.aborted) options.onModelPercent?.(event.percent);
          },
        });
        options.onDispose(() => renderer.dispose());
        return renderer;
      },
      check: (renderer, path) => (path === "webgpu" ? warmUpCheck(renderer.render, signal) : Promise.resolve()),
      signal,
    });
    options.onPath?.(ready.path);
    return ready.renderer.render;
  });
}

/** Plays one clip on an audio element and resolves when it ends (or cannot play). */
function playClip(element: HTMLAudioElement, clip: AudioClip): Promise<void> {
  const url = URL.createObjectURL(new Blob([encodeWav([clip.samples], clip.sampleRate)], { type: "audio/wav" }));
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      element.removeEventListener("ended", finish);
      element.removeEventListener("error", finish);
      URL.revokeObjectURL(url);
      resolve();
    };
    element.addEventListener("ended", finish);
    element.addEventListener("error", finish);
    element.muted = false;
    element.src = url;
    element.play().catch(finish);
    // A safety net if "ended" never comes: the clip's length plus two seconds.
    window.setTimeout(finish, (clip.samples.length / clip.sampleRate) * 1000 + 2000);
  });
}

// UI tests only (stand-in renderer): ?renderDelayMs= slows each sentence so the loading
// screen can be seen. Bounded to 0..2000 ms; ignored with the real renderer.
function fakeDelayMs(): number {
  const raw = Number(new URLSearchParams(location.search).get("renderDelayMs"));
  return Number.isFinite(raw) && raw > 0 ? Math.min(raw, 2000) : 5;
}

export function PlayerView({
  script,
  voice,
  speed,
  deliveryAt,
  fakeRenderer,
  logRender,
  answers = "on",
  answersLeft,
  reports = [],
  reportId = null,
}: {
  script: BriefingScript;
  voice: BriefingVoice;
  speed: number;
  deliveryAt: string;
  fakeRenderer: boolean;
  logRender: (input: unknown) => Promise<RenderLogOutcome>;
  /** Whether this server can answer (run 51); when not, Ask says why without opening the mic. */
  answers?: AnswersAvailability;
  /** Answers left today when the page loaded (run 52); undefined means unknown (no limit shown). */
  answersLeft?: number;
  /** The user's reports; with two or more, a choice of which to play (run 56). */
  reports?: { id: string; name: string }[];
  reportId?: string | null;
}) {
  // Counted down after each answer; a refusal from the server sets it to 0.
  const answersLeftRef = useRef<number | undefined>(answersLeft);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const startCueRef = useRef<HTMLAudioElement | null>(null);
  const endCueRef = useRef<HTMLAudioElement | null>(null);
  const answerRef = useRef<HTMLAudioElement | null>(null);
  const playerRef = useRef<Player | null>(null);
  const unlocked = useRef(false);
  const cueUnlocks = useRef(new Map<HTMLAudioElement, MediaUnlock>());
  const asking = useRef(false);

  const [phase, setPhase] = useState<Phase>({ kind: "preparing", done: 0, total: script.sentences.length });
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [levels, setLevels] = useState<number[]>([]);
  const [state, setState] = useState<PlayerState | null>(null);
  const [listening, setListening] = useState(false);
  // Until the mic has been allowed, a note by Ask says what it does with it (iteration 4).
  const micPermission = useMicPermission();
  const showMicNote = micPermission === "prompt" || micPermission === "denied";
  // Why the last question recording stopped (lib/speech/question-recorder.ts); for tests.
  const [askEnd, setAskEnd] = useState<RecordReason | null>(null);
  const [askQuestion, setAskQuestion] = useState<string | null>(null);
  // Milliseconds from the end of the question to the first answer audio (Phase 3 target: < 5 s).
  const [answerMs, setAnswerMs] = useState<number | null>(null);
  // The Kokoro renderer for spoken answers, prepared on the first Ask and kept.
  const answerVoice = useRef<{ render: RenderSentence; warm: () => Promise<void>; dispose: () => void } | null>(null);
  useEffect(
    () => () => {
      answerVoice.current?.dispose();
      answerVoice.current = null;
    },
    [],
  );
  const askAbort = useRef<AbortController | null>(null);
  useEffect(() => () => askAbort.current?.abort(), []);
  // Speech to text on the phone (Moonshine in a worker), started on the first Ask.
  const transcriber = useRef<WorkerTranscriber | null>(null);
  // Its download on the first Ask (run 50): the last percent, and whether it is in.
  const sttDownload = useRef<{ percent: number | undefined; ready: boolean }>({ percent: undefined, ready: false });
  useEffect(
    () => () => {
      void transcriber.current?.dispose();
      transcriber.current = null;
    },
    [],
  );
  const [note, setNote] = useState<string | null>(null);
  const [budget, setBudget] = useState<BudgetState>("pending");
  // What the loading screen shows; null once the audio is ready or failed.
  const [loading, setLoading] = useState<LoadingStage | null>({ kind: "audio", done: 0, total: script.sentences.length });

  // Render what is missing, build the queue, and attach the player.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const abort = new AbortController();
    let url: string | null = null;
    let disposeRenderer: () => void = () => undefined;

    (async () => {
      let render: RenderSentence;
      // "stand-in" or the path that loaded; read only when something was rendered.
      let renderPath: LoggedRenderPath = "stand-in";
      if (fakeRenderer) {
        render = createFakeRenderer({ delayMs: fakeDelayMs() }).render;
      } else {
        // The graphics chip when there is one, else 8-bit WASM with 4 threads (1 when not
        // cross-origin isolated); a path that fails is disposed and the next one tried
        // (lib/briefing/render-path.ts). The model loads on the first sentence that is not
        // cached, so a reload with every clip cached downloads and starts no model.
        const lazy = lazyKokoroRender({
          signal: abort.signal,
          onModelPercent: (percent) => setLoading({ kind: "model", percent }),
          onDispose: (dispose) => (disposeRenderer = dispose),
          onPath: (path) => (renderPath = path),
        });
        render = lazy.render;
      }
      const store = typeof caches !== "undefined" ? cacheApiClipStore(caches, CLIP_CACHE) : memoryClipStore();
      // Roughly how long the render has left, once it can say honestly (polish iteration 6).
      const timeLeft = createTimeLeft(script.sentences.map((s) => s.text.length));
      const subtle = crypto.subtle;
      const { report, clips, keys } = await prepareClips(script, {
        voice,
        speed,
        store,
        render,
        subtle,
        signal: abort.signal,
        onProgress: (done, total, finished) => {
          timeLeft.record(finished.index, finished.rendered, performance.now());
          setPhase({ kind: "preparing", done, total });
          setLoading({ kind: "audio", done, total, secondsLeft: timeLeft.secondsLeft() });
        },
      });
      disposeRenderer();
      // One row in the render cost log per render that rendered something. In the
      // background: the outcome never holds up or stops playback.
      if (shouldLogRender(report)) {
        logRender(
          renderLogInput(report, deliveryAt, deviceClassHint(navigator as Parameters<typeof deviceClassHint>[0] & Navigator), renderPath),
        )
          .then((out) => {
            if (!abort.signal.aborted) setBudget(out.ok ? (out.over.length ? "over" : "ok") : "error");
          })
          .catch(() => {
            if (!abort.signal.aborted) setBudget("error");
          });
      } else {
        setBudget("none");
      }
      // Clips of another voice or speed (or an older briefing) have other keys, so they are
      // never played; remove them so they do not fill the device's storage.
      // The clips come straight from the render step: nothing is hashed or read twice.
      await pruneClips(store, keys).catch(() => 0);
      const queue = buildQueue(script, clips);
      if (abort.signal.aborted) return;
      url = URL.createObjectURL(new Blob([queue.wav], { type: "audio/wav" }));
      audio.src = url;
      setLevels(waveformLevels(queue, BARS));
      setTimeline(queue.timeline);
      const session = "mediaSession" in navigator ? navigator.mediaSession : null;
      const player = createPlayer({
        media: audio,
        timeline: queue.timeline,
        session,
        makeMetadata: typeof MediaMetadata !== "undefined" ? (init) => new MediaMetadata(init) : undefined,
        onChange: setState,
      });
      playerRef.current = player;
      setState(player.state());
      setPhase({ kind: "ready" });
      setLoading(null);
    })().catch((error: unknown) => {
      if (abort.signal.aborted) return;
      const stage = (error as { stage?: string }).stage;
      setLoading(null);
      setPhase({
        kind: "error",
        message: `Could not prepare the audio${stage ? ` (${stage})` : ""}. Reload the page to try again.`,
      });
    });

    return () => {
      abort.abort();
      disposeRenderer();
      playerRef.current?.dispose();
      playerRef.current = null;
      audio.pause();
      audio.removeAttribute("src");
      if (url) URL.revokeObjectURL(url);
    };
  }, [script, voice, speed, deliveryAt, fakeRenderer, logRender]);

  // The Bell cues, built in the browser.
  useEffect(() => {
    const urls = [URL.createObjectURL(buildCue("bell", true)), URL.createObjectURL(buildCue("bell", false))];
    if (startCueRef.current) startCueRef.current.src = urls[0];
    if (endCueRef.current) endCueRef.current.src = urls[1];
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  // Follow the clock every frame while playing, so the highlight keeps up.
  const playing = state?.status === "playing";
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      playerRef.current?.refresh();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // Position for the time labels and the waveform (refreshed by the frames above).
  const [position, setPosition] = useState(0);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const update = () => setPosition(audio.currentTime);
    const events = ["timeupdate", "seeked", "pause", "play"];
    events.forEach((e) => audio.addEventListener(e, update));
    return () => events.forEach((e) => audio.removeEventListener(e, update));
  }, []);

  // iPhones only let a page start sound after a tap: play each cue silently once, during
  // the first Play tap, so they can sound later without one.
  // (lib/briefing/media-unlock.ts: a later cue claims its element, so the unlock can never
  // pause a cue that is sounding.)
  const unlockCues = useCallback(() => {
    if (unlocked.current) return;
    unlocked.current = true;
    for (const element of [startCueRef.current, endCueRef.current]) {
      if (element) cueUnlocks.current.set(element, unlockMedia(element));
    }
  }, []);

  const playCue = useCallback(
    (element: HTMLAudioElement | null) =>
      new Promise<void>((resolve) => {
        if (!element) return resolve();
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          element.removeEventListener("ended", finish);
          resolve();
        };
        element.addEventListener("ended", finish);
        cueUnlocks.current.get(element)?.release();
        element.currentTime = 0;
        element.play().catch(finish);
        window.setTimeout(finish, 1500);
      }),
    [],
  );

  const toggle = useCallback(() => {
    const player = playerRef.current;
    if (!player || asking.current) return;
    unlockCues();
    void player.toggle().then((result) => {
      if (result === "failed") setNote("The browser blocked playback. Tap Play again.");
      else setNote(null);
    });
  }, [unlockCues]);

  const ask = useCallback(async () => {
    const player = playerRef.current;
    if (!player || asking.current) return;
    const off = answersOffNote(answers);
    if (off) {
      setNote(off);
      return;
    }
    if (answersLeftRef.current !== undefined && answersLeftRef.current <= 0) {
      setNote(DAILY_LIMIT_NOTE);
      return;
    }
    asking.current = true;
    // Made inside the tap: iOS only lets an AudioContext start from a user gesture.
    const context = new AudioContext();
    // The speech-to-text model loads while the question is spoken (a no-op once loaded).
    if (!transcriber.current) {
      // While a question waits on the download, the loading screen shows its percent.
      const onProgress = (percent: number | undefined) => {
        sttDownload.current.percent = percent;
        setLoading((now) =>
          now?.kind === "answer" && now.step === "transcribing" && !sttDownload.current.ready ? { ...now, percent } : now,
        );
      };
      transcriber.current = fakeRenderer ? createFakeTranscriber({ onProgress }) : createWorkerTranscriber({ onProgress });
    }
    const stt = transcriber.current;
    void stt
      .load()
      .then(() => {
        sttDownload.current.ready = true;
        setLoading((now) => (now?.kind === "answer" && now.step === "transcribing" ? { kind: "answer", step: "transcribing" } : now));
      })
      .catch(() => undefined); // a failure shows when transcribing
    // The answer's voice gets ready while the question is spoken too.
    if (!answerVoice.current) {
      if (fakeRenderer) {
        const fake = createFakeRenderer({ delayMs: 5 });
        answerVoice.current = { render: fake.render, warm: async () => undefined, dispose: () => undefined };
      } else {
        let dispose: () => void = () => undefined;
        const lazy = lazyKokoroRender({ signal: new AbortController().signal, onDispose: (d) => (dispose = d) });
        answerVoice.current = { render: lazy.render, warm: lazy.warm, dispose: () => dispose() };
      }
    }
    const voiceOut = answerVoice.current;
    void voiceOut.warm().catch(() => undefined);
    // The answer element may sound later without a tap (iOS): play it silently now.
    const answerUnlock = answerRef.current ? unlockMedia(answerRef.current) : null;
    setListening(true);
    setNote(null);
    setAskEnd(null);
    player.micOpened();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (error) {
      void context.close().catch(() => undefined);
      setNote(micFailureNote(error));
      setListening(false);
      asking.current = false;
      await player.micClosed();
      return;
    }
    await playCue(startCueRef.current);
    // Listens until the question ends (about 0.6 s of quiet), nobody speaks for 5 s, or
    // 10 s pass. The clip stays in memory; transcribing it on the phone comes next (run 40).
    const abort = new AbortController();
    askAbort.current = abort;
    const recorded = await recordQuestion(micAudio(stream, context), { signal: abort.signal });
    const questionEnd = performance.now();
    askAbort.current = null;
    setAskEnd(recorded.reason);
    setListening(false);
    if (recorded.reason === "cancelled") {
      answerUnlock?.release();
      return;
    }
    await playCue(endCueRef.current);
    // Transcribe on the phone while the briefing stays paused; the audio never leaves it.
    let question = "";
    let heard = recorded.reason !== "no_speech";
    if (heard) {
      const download = sttDownload.current;
      setLoading({ kind: "answer", step: "transcribing", percent: download.ready ? undefined : download.percent });
      try {
        question = (await stt.transcribe(recorded.samples, recorded.sampleRate)).trim();
      } catch {
        heard = false;
      }
      setLoading(null);
    }
    setAskQuestion(question || null);

    // Answer it (the mic is closed): look it up, speak each sentence as soon as it arrives,
    // then say the sources. The briefing stays paused until the answer has been heard.
    let answerNote = "";
    const target = question ? answerTargetItem(script.sentences, player.state().sentence) : null;
    if (question && target && answerRef.current) {
      const element = answerRef.current;
      setAnswerMs(null);
      setLoading({ kind: "answer", step: "searching" });
      const queue = createSpeechQueue({
        render: async (text) => (await voiceOut.render(text, voice, speed)).clip,
        play: (clip) => playClip(element, clip),
        onFirstPlay: () => {
          answerUnlock?.release();
          setLoading(null);
          setAnswerMs(Math.round(performance.now() - questionEnd));
          setNote("Answering.");
        },
      });
      const feed = createSentenceFeed((sentence) => {
        setLoading((current) => (current?.kind === "answer" && current.step === "searching" ? { kind: "answer", step: "speaking" } : current));
        queue.push(sentence);
      }, { shortFirst: true });
      try {
        const result = await fetchAnswer({ question, newsletterId: target, onText: (text) => feed.push(text) });
        feed.end();
        const sources = sourcesSentence(result.sources);
        queue.push(sources);
        queue.close();
        await queue.done;
        answerNote = `${result.text} ${sources}`.trim();
        if (answersLeftRef.current !== undefined) answersLeftRef.current = Math.max(answersLeftRef.current - 1, 0);
      } catch (error) {
        queue.close();
        await queue.done.catch(() => undefined);
        if (error instanceof AnswerFetchError && error.kind === "daily_limit") answersLeftRef.current = 0;
        answerNote =
          error instanceof AnswerFetchError && error.kind === "not_configured"
            ? "Answers are not set up on this server yet."
            : error instanceof AnswerFetchError && error.kind === "daily_limit"
              ? DAILY_LIMIT_NOTE
              : "I could not answer that. Try again.";
      }
      setLoading(null);
    }

    asking.current = false;
    const result = await player.micClosed();
    if (result === "failed") setNote("The browser blocked playback. Tap Play again.");
    else if (recorded.reason === "no_speech" || (heard && !question)) setNote("I did not hear a question. Tap Ask to try again.");
    else if (!heard) setNote("I could not make out the question. Tap Ask to try again.");
    else if (!target) setNote(`You asked: "${question}". There is no newsletter to answer from.`);
    else setNote(`You asked: "${question}". ${answerNote}`);
  }, [playCue, fakeRenderer, script, voice, speed, answers]);

  const ready = phase.kind === "ready" && timeline !== null && state !== null;
  const isListening = listening;
  const sentence = ready ? state.sentence : 0;
  const section = ready ? state.section : null;
  const title = section === null || !timeline ? BRIEFING_TITLE : timeline.sections[section].title;
  const duration = timeline?.duration ?? 0;
  const played = duration > 0 ? Math.min(1, position / duration) : 0;
  const sentences = timeline?.sentences ?? [];
  const where =
    !timeline || timeline.sections.length === 0
      ? ""
      : section === null
        ? position < (timeline.sections[0]?.start ?? 0)
          ? "Intro"
          : "Outro"
        : `${section + 1} of ${timeline.sections.length}`;
  const controlsOff = !ready || isListening;

  return (
    <main className="px-page px-player" data-render-budget={budget} data-ask-end={askEnd ?? undefined} data-ask-question={askQuestion ?? undefined} data-answer-ms={answerMs ?? undefined} aria-busy={loading ? true : undefined}>
      {loading ? <LoadingScreen stage={loading} /> : null}
      <header className="px-header">
        <Link href="/" className="px-btn px-btn-quiet px-square" aria-label="Back to home">
          <BackIcon />
        </Link>
        <span className="px-label" data-testid="where">
          {ready ? `${where}${where ? " · " : ""}${clock(duration - position)} left` : ""}
        </span>
      </header>

      {reports.length > 1 ? (
        <nav aria-label="Reports" className="px-chips" data-testid="report-choice">
          {reports.map((r) => (
            <Link
              key={r.id}
              href={`/listen?report=${r.id}`}
              className={r.id === reportId ? "px-chip px-chip-on px-chip-link" : "px-chip px-chip-link"}
              aria-current={r.id === reportId ? "page" : undefined}
            >
              {r.name}
            </Link>
          ))}
        </nav>
      ) : null}

      <div className="px-field">
        <span className="px-label px-muted">Now playing</span>
        <h1 className="px-h1" data-testid="now-playing">
          {title}
        </h1>
      </div>

      <div className="px-card px-lines" aria-live="off">
        {ready ? (
          [sentence - 1, sentence, sentence + 1]
            .filter((i) => i >= 0 && i < sentences.length)
            .map((i) =>
              i === sentence ? (
                <p
                  key={i}
                  className="px-line px-line-current"
                  data-testid="current-sentence"
                  data-index={i}
                  data-start={sentences[i].start}
                  data-end={sentences[i].end}
                  aria-current="true"
                >
                  {sentences[i].text}
                </p>
              ) : (
                <p key={i} className="px-line px-muted">
                  {sentences[i].text}
                </p>
              ),
            )
        ) : (
          <p className="px-line px-muted">Your briefing will show here, a sentence at a time.</p>
        )}
      </div>

      <div className="px-field">
        <div
          className="px-wave"
          role="progressbar"
          aria-label="Briefing progress"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(position)}
          aria-valuetext={`${clock(position)} of ${clock(duration)}`}
        >
          {(levels.length ? levels : Array.from({ length: BARS }, () => 0.15)).map((level, i) => (
            <span
              key={i}
              className={(i + 0.5) / BARS <= played ? "px-bar px-bar-played" : "px-bar"}
              style={{ height: `${Math.round(8 + level * 40)}px` }}
            />
          ))}
        </div>
        <div className="px-header px-label">
          <span data-testid="position">{clock(position)}</span>
          <span>{clock(duration)}</span>
        </div>
      </div>

      <Link href="/settings/listening" className="px-row px-chip-link" data-testid="voice-speed-link">
        <span className="px-chips">
          {(Object.keys(VOICE_LABELS) as BriefingVoice[]).map((v) => (
            <span key={v} className={v === voice ? "px-chip px-chip-on" : "px-chip"} data-testid={v === voice ? "voice" : undefined}>
              {VOICE_LABELS[v]}
              {v === voice ? <span className="px-visually-hidden"> (voice in use)</span> : null}
            </span>
          ))}
        </span>
        <span className="px-chip px-chips" data-testid="speed">
          {speed.toFixed(2)}x
        </span>
        <span className="px-visually-hidden">Change voice and speed in settings</span>
      </Link>

      <div className="px-transport">
        <button type="button" className="px-btn" onClick={() => playerRef.current?.previousNewsletter()} disabled={controlsOff}>
          <PrevIcon />
          <span className="px-visually-hidden">Previous newsletter</span>
        </button>
        <button type="button" className="px-btn" onClick={() => playerRef.current?.seekBy(-15)} disabled={controlsOff}>
          -15s<span className="px-visually-hidden"> back</span>
        </button>
        <button type="button" className="px-btn" onClick={() => playerRef.current?.seekBy(15)} disabled={controlsOff}>
          +15s<span className="px-visually-hidden"> forward</span>
        </button>
        <button type="button" className="px-btn" onClick={() => playerRef.current?.nextNewsletter()} disabled={controlsOff}>
          <NextIcon />
          <span className="px-visually-hidden">Next newsletter</span>
        </button>
      </div>

      <div className="px-player-main">
        <button type="button" className="px-play" onClick={toggle} disabled={controlsOff}>
          {playing ? <PauseIcon /> : <PlayIcon />}
          <span className="px-visually-hidden">{playing ? "Pause" : "Play"}</span>
        </button>
        <button
          type="button"
          className="px-btn px-btn-primary px-ask"
          onClick={() => void ask()}
          disabled={controlsOff}
          aria-describedby={showMicNote ? "mic-note" : undefined}
        >
          <MicIcon />
          Ask
        </button>
      </div>
      {showMicNote ? (
        <p className="px-note" id="mic-note" data-testid="mic-note">
          Ask uses the microphone only after you tap Ask, for up to 10 seconds, and turns your words into text on this
          device. <Link href="/privacy#voice">More about your voice</Link>
        </p>
      ) : null}

      <p className="px-body px-muted" role="status" data-testid="player-status">
        {phase.kind === "preparing"
          ? `Preparing audio: ${phase.done} of ${phase.total} sentences.`
          : phase.kind === "error"
            ? ""
            : isListening
              ? "Listening. Ask your question; I stop when you do."
              : (note ?? (playing ? "Playing" : state?.status === "ended" ? "Finished" : "Paused"))}
      </p>
      {phase.kind === "error" ? (
        <p className="px-alert" role="alert">
          {phase.message}
        </p>
      ) : null}

      <audio ref={audioRef} data-testid="briefing-audio" playsInline preload="auto" />
      <audio ref={startCueRef} data-testid="cue-start" playsInline preload="auto" />
      <audio ref={endCueRef} data-testid="cue-end" playsInline preload="auto" />
      <audio ref={answerRef} data-testid="answer-audio" playsInline preload="auto" />
    </main>
  );
}
