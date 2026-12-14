// POST /api/events (run 64): the browser's analytics events reach PostHog only through
// here. Same-origin and signed-in only. The user id comes from the session, never the
// body; the body may hold only an allowed event (lib/analytics/events.ts). A per-user cap
// keeps one tab from burning the free plan. PostHog failures never reach the page.
import type { NextRequest } from "next/server";
import { isSameOriginPost } from "../auth/access";
import { parseAnalyticsEvent } from "../analytics/events";
import type { AnalyticsConfig } from "../analytics/posthog";

export interface EventsRouteDeps {
  getUser(request: NextRequest): Promise<{ id: string } | null>;
  /** Null when analytics is off (no POSTHOG_KEY). */
  config(): AnalyticsConfig | null;
  capture(config: AnalyticsConfig, userId: string, input: unknown): Promise<boolean>;
  /** False once this user is past the cap for the current window. */
  allow(userId: string): boolean;
}

const status = (code: number) => new Response(null, { status: code, headers: { "Cache-Control": "no-store" } });

export async function handleEvents(request: NextRequest, deps: EventsRouteDeps): Promise<Response> {
  if (!isSameOriginPost(request)) return status(403);
  const user = await deps.getUser(request).catch(() => null);
  if (!user) return status(401);

  let body: { event?: unknown; properties?: unknown };
  try {
    body = await request.json();
  } catch {
    return status(400);
  }
  // Only the event and its properties are read: anything else in the body is ignored.
  const parsed = parseAnalyticsEvent({ event: body?.event, properties: body?.properties });
  if (!parsed) return status(400);

  const config = deps.config();
  if (!config) return status(204);
  if (!deps.allow(user.id)) return status(429);
  await deps.capture(config, user.id, parsed).catch(() => false);
  return status(204);
}

/**
 * A fixed-window cap per user, kept in this server instance's memory. On serverless each
 * instance has its own count, so the real ceiling is a few times `max`; that is enough to
 * stop a runaway loop, and PostHog's own billing limit is the hard stop.
 */
export function createEventLimiter(options: { max: number; windowMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();
  return (userId: string): boolean => {
    const t = now();
    const w = windows.get(userId);
    if (!w || t - w.start > options.windowMs) {
      if (windows.size > 10_000) windows.clear();
      windows.set(userId, { start: t, count: 1 });
      return true;
    }
    if (w.count >= options.max) return false;
    w.count += 1;
    return true;
  };
}
