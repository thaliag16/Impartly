import { describe, expect, it } from "vitest";
import { SILENT_WAV_SECONDS, silentWav, unlockMedia, type UnlockableMedia } from "./media-unlock";
import { decodeWav } from "../speech/wav";

/**
 * A media element that follows the HTML spec's play-promise rules the way iOS Safari does:
 *   * play() with no source returns a promise that stays pending until a load;
 *   * a new source (a load) rejects every pending play promise with AbortError;
 *   * pause() rejects every pending play promise with AbortError;
 *   * play() outside a user gesture is refused (NotAllowedError) unless the element was
 *     played during an earlier gesture (iOS remembers the element).
 */
class FakeMedia implements UnlockableMedia {
  muted = false;
  paused = true;
  currentTime = 0;
  inGesture = false;
  activated = false;
  plays = 0;
  private source = "";
  private pending: { resolve: () => void; reject: (error: DOMException) => void }[] = [];

  get src() {
    return this.source;
  }
  set src(value: string) {
    this.rejectPending("The play() request was interrupted by a new load request.");
    this.source = value;
    this.currentTime = 0;
    this.paused = true;
  }

  play(): Promise<void> {
    this.plays++;
    if (this.inGesture) this.activated = true;
    if (!this.activated) return Promise.reject(new DOMException("The request is not allowed by the user agent", "NotAllowedError"));
    this.paused = false;
    return new Promise<void>((resolve, reject) => {
      this.pending.push({ resolve, reject });
      // With no source it waits for one; with one, it resolves when playback starts: after
      // loading, a task later (a pause() before then rejects it).
      if (this.source) setTimeout(() => this.start(), 0);
    });
  }

  private start() {
    if (this.paused || !this.source) return;
    for (const p of this.pending.splice(0)) p.resolve();
  }

  pause() {
    this.paused = true;
    this.rejectPending("The play() request was interrupted by a call to pause().");
  }

  private rejectPending(message: string) {
    const waiting = this.pending.splice(0);
    for (const p of waiting) p.reject(new DOMException(message, "AbortError"));
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const SILENT_URL = "blob:silent";

/** The old /spike/voice unlock: a muted play with no source, paused whenever it settles. */
function oldUnlock(media: FakeMedia) {
  media.muted = true;
  void media
    .play()
    .catch(() => undefined)
    .finally(() => {
      media.pause();
      media.muted = false;
    });
}

describe("the old unlock (reproduces Thalia's iPhone log)", () => {
  it("lets the first sentence's play be aborted by the unlock's late pause()", async () => {
    const media = new FakeMedia();
    media.inGesture = true;
    oldUnlock(media);
    media.inGesture = false;
    await tick(); // the model renders the first sentence: seconds later, outside the tap
    media.src = "blob:sentence-1";
    const first = media.play();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    expect(media.paused).toBe(true);
  });
});

describe("unlockMedia", () => {
  it("plays a silent clip inside the tap, synchronously, and pauses it once it starts", async () => {
    const media = new FakeMedia();
    media.inGesture = true;
    const unlock = unlockMedia(media, () => SILENT_URL);
    // Everything that needs the gesture happened before unlockMedia returned.
    expect(media.plays).toBe(1);
    expect(media.src).toBe(SILENT_URL);
    expect(media.muted).toBe(true);
    media.inGesture = false;
    await expect(unlock.done).resolves.toBe("unlocked");
    expect(media.paused).toBe(true);
    expect(media.muted).toBe(false);
  });

  it("the first sentence then plays by itself outside the tap, and nothing pauses it", async () => {
    const media = new FakeMedia();
    media.inGesture = true;
    const unlock = unlockMedia(media, () => SILENT_URL);
    media.inGesture = false;
    await tick();
    unlock.release();
    media.src = "blob:sentence-1";
    await expect(media.play()).resolves.toBeUndefined();
    await unlock.done;
    await tick();
    expect(media.paused).toBe(false);
    expect(media.muted).toBe(false);
  });

  it("a sentence ready before the silent clip started is not paused by the unlock either", async () => {
    const media = new FakeMedia();
    media.inGesture = true;
    const unlock = unlockMedia(media, () => SILENT_URL);
    media.inGesture = false;
    unlock.release(); // at once, before the silent play settles
    media.src = "blob:sentence-1";
    const first = media.play();
    await expect(first).resolves.toBeUndefined();
    await unlock.done;
    await tick();
    expect(media.paused).toBe(false);
    expect(media.muted).toBe(false);
  });

  it("keeps an element's own source (a cue) and rewinds it after the silent unlock", async () => {
    const media = new FakeMedia();
    media.src = "blob:bell";
    media.inGesture = true;
    const unlock = unlockMedia(media, () => SILENT_URL);
    media.inGesture = false;
    expect(media.src).toBe("blob:bell");
    await expect(unlock.done).resolves.toBe("unlocked");
    expect(media.paused).toBe(true);
    expect(media.currentTime).toBe(0);
    expect(media.muted).toBe(false);
  });

  it("reports a refused unlock without throwing (no tap), and leaves the element unmuted", async () => {
    const media = new FakeMedia();
    const unlock = unlockMedia(media, () => SILENT_URL);
    await expect(unlock.done).resolves.toBe("failed");
    expect(media.muted).toBe(false);
  });

  it("does not touch an element that is already playing", async () => {
    const media = new FakeMedia();
    media.inGesture = true;
    media.src = "blob:briefing";
    await media.play();
    const unlock = unlockMedia(media, () => SILENT_URL);
    await expect(unlock.done).resolves.toBe("unlocked");
    expect(media.paused).toBe(false);
    expect(media.src).toBe("blob:briefing");
  });
});

describe("silentWav", () => {
  it("is a short, valid, all-zero 16-bit WAV", () => {
    const wav = decodeWav(silentWav());
    expect(wav.samples.length / wav.sampleRate).toBeCloseTo(SILENT_WAV_SECONDS, 3);
    expect(wav.samples.every((s) => s === 0)).toBe(true);
  });
});
