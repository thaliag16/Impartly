// The browser's side of analytics (run 64): posts one allowed event to /api/events, which
// sends it to PostHog for the signed-in user. Fire-and-forget: it never throws, never
// blocks, and drops anything off the allow list before it leaves the browser. When
// analytics is off the server just answers 204, so callers never need to check.
import { parseAnalyticsEvent, type ANALYTICS_EVENTS, type AnalyticsEventName } from "./events";

type Value<K> = K extends "count" | "number" ? number : K extends "boolean" ? boolean : K extends readonly (infer C)[] ? C : string;
type Props<E extends AnalyticsEventName> = { [P in keyof (typeof ANALYTICS_EVENTS)[E]]: Value<(typeof ANALYTICS_EVENTS)[E][P]> };

export async function track<E extends AnalyticsEventName>(
  event: E,
  properties: Props<E>,
  options: { fetch?: typeof fetch } = {},
): Promise<void> {
  const parsed = parseAnalyticsEvent({ event, properties });
  if (!parsed) return;
  try {
    await (options.fetch ?? fetch)("/api/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(parsed),
      keepalive: true,
    });
  } catch {
    // Analytics never breaks the page.
  }
}
