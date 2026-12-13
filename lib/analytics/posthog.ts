// The one module that talks to PostHog (run 63). The server sends each allowed event to
// PostHog's capture API (POST <host>/i/v0/e/, https://posthog.com/docs/api/capture), so:
// no PostHog script or cookie in the browser, the allow list in ./events cannot be
// bypassed, and PostHog sees the server's address, not the listener's. Off unless
// POSTHOG_KEY is set; a self-hosted copy sends nothing to anyone by default.
// Analytics never breaks the app: every failure is `false`, never a throw.

import { parseAnalyticsEvent } from "./events";

export interface AnalyticsConfig {
  key: string;
  host: string;
}

const DEFAULT_HOST = "https://us.i.posthog.com";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMEOUT_MS = 3_000;

/** PostHog settings from the environment, or null when analytics is off. */
export function analyticsConfig(env: Record<string, string | undefined>): AnalyticsConfig | null {
  const key = env.POSTHOG_KEY?.trim();
  if (!key) return null;
  const raw = env.POSTHOG_HOST?.trim() || DEFAULT_HOST;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  return { key, host: url.origin };
}

/** Sends one event for the signed-in user. True only when PostHog accepted it. */
export async function captureEvent(
  config: AnalyticsConfig | null,
  userId: string,
  input: unknown,
  options: { fetcher?: typeof fetch; now?: Date } = {},
): Promise<boolean> {
  if (!config || !UUID.test(userId)) return false;
  const parsed = parseAnalyticsEvent(input);
  if (!parsed) return false;
  const fetcher = options.fetcher ?? fetch;
  try {
    const res = await fetcher(`${config.host}/i/v0/e/`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        api_key: config.key,
        event: parsed.event,
        distinct_id: userId,
        timestamp: (options.now ?? new Date()).toISOString(),
        properties: { ...parsed.properties, $lib: "impartly-server" },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}
