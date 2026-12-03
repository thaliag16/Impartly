// Unlocking an <audio> element inside a tap, so it can play later without one.
//
// iOS Safari lets a page start sound only from a user gesture, but it remembers an element
// that was played during one. A page that renders first and plays later (/spike/voice plays
// each sentence as soon as it is rendered, seconds after the tap) must therefore play the
// element inside the tap. Thalia's iPhone log (2026-12-02) showed how the old unlock failed:
// it called play() on an element with no source, which stays pending (HTML spec), and paused
// the element whenever that promise settled. The promise settled only when the first
// sentence's source was set, seconds later, so the unlock's pause() aborted the first
// sentence: "PLAYBACK BLOCKED: AbortError".
//
// unlockMedia() instead, synchronously inside the tap:
//   * gives an element with no source a real one: a short silent WAV;
//   * plays it muted, and pauses it once it starts, but only if the element still holds
//     the silent clip (or its own source, rewound) and nobody has claimed it since;
//   * release() is called before the page plays something real on the element: from then
//     on the unlock touches nothing.

import { encodeWav } from "../speech/wav";

/** The parts of an HTMLMediaElement this uses (a fake in unit tests). */
export interface UnlockableMedia {
  src: string;
  muted: boolean;
  paused: boolean;
  currentTime: number;
  play(): Promise<void>;
  pause(): void;
}

export const SILENT_WAV_SECONDS = 0.05;
const SILENT_RATE = 24_000;

/** A short, all-zero 16-bit mono WAV. */
export function silentWav(): ArrayBuffer {
  return encodeWav([new Float32Array(Math.round(SILENT_WAV_SECONDS * SILENT_RATE))], SILENT_RATE);
}

/** A blob: URL for the silent WAV (same-origin, so cross-origin isolation allows it). */
export function silentWavUrl(): string {
  return URL.createObjectURL(new Blob([silentWav()], { type: "audio/wav" }));
}

export interface MediaUnlock {
  /** "unlocked" once the element played inside the tap; "failed" if the browser refused. */
  done: Promise<"unlocked" | "failed">;
  /** Call before playing something real on the element: the unlock then leaves it alone. */
  release(): void;
}

/**
 * Must be called synchronously inside the tap's event handler (no await before it).
 * `makeSilentUrl` is called only when the element has no source.
 */
export function unlockMedia(media: UnlockableMedia, makeSilentUrl: () => string = silentWavUrl): MediaUnlock {
  if (!media.paused) return { done: Promise.resolve("unlocked"), release: () => undefined };

  let released = false;
  const ownSource = media.src;
  const unlockSource = ownSource || makeSilentUrl();
  if (!ownSource) media.src = unlockSource;
  media.muted = true;
  let started: Promise<void>;
  try {
    started = media.play();
  } catch (error) {
    started = Promise.reject(error);
  }

  const done = started.then(
    () => {
      if (!released && media.src === unlockSource) {
        media.pause();
        media.currentTime = 0;
      }
      return "unlocked" as const;
    },
    () => "failed" as const,
  );
  void done.finally(() => {
    if (!released) media.muted = false;
  });

  return {
    done,
    release() {
      if (released) return;
      released = true;
      media.muted = false;
    },
  };
}
