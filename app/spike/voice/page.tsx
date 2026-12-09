// The voice spike (/spike/voice). The page itself is ./voice-test.tsx. This server wrapper
// turns on the UI tests' stand-in renderer only when the server has
// IMPARTLY_E2E_FAKE_RENDER=1 (set in playwright.config.ts only) and the address asks for it
// with ?renderer=stand-in, so other UI tests still drive the real Kokoro worker here.

import { fakeRendererEnabled } from "../../listen/data";
import { VoiceTest } from "./voice-test";

export const dynamic = "force-dynamic";

export default async function VoiceTestPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { renderer } = await searchParams;
  return <VoiceTest fakeRenderer={fakeRendererEnabled() && renderer === "stand-in"} />;
}
