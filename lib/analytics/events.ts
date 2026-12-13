// The analytics events Impartly may send, and the only properties each may carry (run 63).
// Kinds hold numbers, booleans, a catalog slug or a fixed choice: there is no kind for free
// text, so newsletter text, summaries, subjects, addresses, questions and answers cannot be
// sent by construction. Anything not on this list is refused whole, not trimmed.

type Kind = "count" | "number" | "boolean" | "slug" | readonly string[];

export const ANALYTICS_EVENTS = {
  // Listening
  briefing_loaded: { items: "count", reports: "count" },
  briefing_played: {},
  briefing_finished: {},
  item_skipped: { direction: ["next", "previous"] },
  voice_or_speed_changed: {},
  // Speech on the phone (the numbers render_log already stores)
  render_finished: { rtf: "number", path: ["wasm", "webgpu"], cached_share: "number" },
  // Asking
  ask_opened: {},
  answer_spoken: { first_audio_ms: "count", searches: "count" },
  ask_refused: { reason: ["cap", "off"] },
  // Setup
  newsletter_switched: { catalog_id: "slug", on: "boolean" },
  report_created: {},
  free_limit_hit: {},
  signed_up: {},
} as const satisfies Record<string, Record<string, Kind>>;

export type AnalyticsEventName = keyof typeof ANALYTICS_EVENTS;
export type AnalyticsProperties = Record<string, number | boolean | string>;
export interface AnalyticsEvent {
  event: AnalyticsEventName;
  properties: AnalyticsProperties;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_COUNT = 1_000_000_000;

function valid(kind: Kind, value: unknown): boolean {
  if (Array.isArray(kind)) return typeof value === "string" && kind.includes(value);
  switch (kind) {
    case "count":
      return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= MAX_COUNT;
    case "number":
      return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_COUNT;
    case "boolean":
      return typeof value === "boolean";
    case "slug":
      return typeof value === "string" && value.length <= 60 && SLUG.test(value);
    default:
      return false;
  }
}

/** An allowed event with only allowed, well-formed properties, or null. */
export function parseAnalyticsEvent(input: unknown): AnalyticsEvent | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { event, properties = {} } = input as { event?: unknown; properties?: unknown };
  if (typeof event !== "string" || !Object.hasOwn(ANALYTICS_EVENTS, event)) return null;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return null;
  const spec = ANALYTICS_EVENTS[event as AnalyticsEventName] as Record<string, Kind>;
  const out: AnalyticsProperties = {};
  for (const [name, value] of Object.entries(properties)) {
    if (!Object.hasOwn(spec, name) || !valid(spec[name], value)) return null;
    out[name] = value as number | boolean | string;
  }
  return { event: event as AnalyticsEventName, properties: out };
}
