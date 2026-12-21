// The privacy promise about your voice (polish iteration 7): "Your words are turned into
// text on your device. The recording never leaves your device." A real Ask, with a scripted
// voice, while every request, beacon and socket the page opens is recorded: the only thing
// that leaves is the question's text and the newsletter's id, as JSON.
import { expect, test, type Page, type Request } from "@playwright/test";
import { seedOneBriefing } from "./seed";
import { signIn } from "./sign-in";

/** Requests that could carry audio: an audio, binary or multipart type, a WAV header, or a large body. */
function audioLike(requests: Request[]): string[] {
  return requests
    .filter((r) => {
      const type = r.headers()["content-type"] ?? "";
      const body = r.postDataBuffer();
      return (
        type.startsWith("audio/") ||
        type.includes("octet-stream") ||
        type.includes("multipart") ||
        (body !== null && (body.length > 4096 || body.subarray(0, 4).toString("latin1") === "RIFF"))
      );
    })
    .map((r) => `${r.method()} ${r.url()}`);
}

/** Every request and socket the page opens from now on. */
function record(page: Page) {
  const sent: Request[] = [];
  const sockets: string[] = [];
  page.on("request", (r) => sent.push(r));
  page.on("websocket", (ws) => sockets.push(ws.url()));
  return { sent, sockets };
}

test("the audio check catches a recording sent as a WAV (control)", async ({ page }) => {
  await page.goto("/login");
  const { sent } = record(page);
  await page.evaluate(async () => {
    const wav = new Uint8Array(44 + 32000);
    wav.set([0x52, 0x49, 0x46, 0x46]); // "RIFF"
    await fetch("/api/answer", { method: "POST", body: wav }).catch(() => undefined);
  });
  await expect.poll(() => audioLike(sent).length).toBe(1);
});

test("asking sends the question's text only: no audio, no recording, nothing else", async ({ page }) => {
  // A scripted mic: 1.2 s of a voice-like tone, then silence.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 220;
      gain.gain.value = 0.3;
      gain.gain.setValueAtTime(0, ctx.currentTime + 1.2);
      const out = ctx.createMediaStreamDestination();
      osc.connect(gain).connect(out);
      osc.start();
      return out.stream;
    };
  });
  await seedOneBriefing(page);
  await signIn(page, "/listen");
  const play = page.getByRole("button", { name: "Play", exact: true });
  await expect(play).toBeEnabled({ timeout: 30_000 });
  await play.click();
  await expect(page.getByTestId("player-status")).toHaveText("Playing");

  const { sent, sockets } = record(page);

  await page.getByRole("button", { name: "Ask" }).click();
  await expect(page.locator("main")).toHaveAttribute("data-ask-end", "done", { timeout: 10_000 });
  await expect(page.getByTestId("player-status")).toContainText("stand-in answer", { timeout: 15_000 });

  const outgoing = sent.filter((r) => r.method() !== "GET" || r.postData() !== null);
  expect(audioLike(outgoing)).toEqual([]);
  expect(sockets).toEqual([]);

  // Exactly one question went out, as JSON with two fields: the words and the newsletter.
  const asks = outgoing.filter((r) => new URL(r.url()).pathname === "/api/answer");
  expect(asks).toHaveLength(1);
  const body = asks[0].postDataJSON() as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(["newsletterId", "question"]);
  expect(typeof body.question).toBe("string");
  expect((body.question as string).length).toBeLessThan(500);
});
