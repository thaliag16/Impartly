// What the loading screen says at each stage (app/ui/loading-screen.tsx draws it).
//
//   * model:  the Kokoro voice model is loading (download percent when the worker reports it).
//   * audio:  the briefing's sentences are being rendered (done of total), with the time
//             left once there is an honest estimate (./time-left.ts, polish iteration 6).
//   * answer: a spoken question is being answered. On the first question the listening
//             (speech-to-text) model may still be downloading; transcribing then carries
//             its percent (run 50).
//
// Pure, so it is unit tested (loading.test.ts). A percent is shown only when it is real:
// the answer steps have none (except that download), so the screen shows an open-ended
// animation instead.

import { timeLeftText } from "./time-left";

export type AnswerStep = "transcribing" | "searching" | "speaking";

export type LoadingStage =
  | { kind: "model"; percent?: number }
  | { kind: "audio"; done: number; total: number; secondsLeft?: number | null }
  | { kind: "answer"; step: AnswerStep; percent?: number };

export interface LoadingCopy {
  /** Small label above the title (Silkscreen). */
  label: string;
  /** The headline (Pixelify Sans); also the progress bar's accessible name. */
  title: string;
  /** One line of plain text (DM Sans). */
  detail: string;
  /** 0 to 100, or null when there is no honest number. */
  percent: number | null;
}

const clampPercent = (value: number | undefined): number | null =>
  value === undefined || !Number.isFinite(value) ? null : Math.round(Math.max(0, Math.min(100, value)));

const ANSWER_COPY: Record<AnswerStep, { title: string; detail: string }> = {
  transcribing: { title: "Catching that", detail: "Turning your question into text." },
  searching: { title: "Looking that up", detail: "Checking the newsletter and the web for an answer." },
  speaking: { title: "Getting the answer ready", detail: "Putting the answer into words you can hear." },
};

export function loadingCopy(stage: LoadingStage): LoadingCopy {
  switch (stage.kind) {
    case "model": {
      const percent = clampPercent(stage.percent);
      return {
        label: "Voice model",
        title: "Warming up the voice",
        detail:
          percent === null
            ? "Getting the voice ready."
            : `Downloading ${percent}%. This happens once; after that it lives on your phone.`,
        percent,
      };
    }
    case "audio":
      return {
        label: "Audio",
        title: "Recording your briefing",
        detail: [`${stage.done} of ${stage.total} sentence${stage.total === 1 ? "" : "s"} ready.`, timeLeftText(stage.secondsLeft ?? null)]
          .filter(Boolean)
          .join(" "),
        percent: stage.total > 0 ? clampPercent((stage.done / stage.total) * 100) : null,
      };
    case "answer": {
      const percent = stage.step === "transcribing" ? clampPercent(stage.percent) : null;
      if (percent !== null) {
        return {
          label: "Your question",
          title: "Getting ready to listen",
          detail: `Downloading the listening model, ${percent}%. This happens once; after that it lives on your phone.`,
          percent,
        };
      }
      return { label: "Your question", ...ANSWER_COPY[stage.step], percent: null };
    }
  }
}
