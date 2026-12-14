import "server-only";
import type { NextRequest } from "next/server";
import { handleEvents } from "../../../lib/routes/events";
import { eventsRouteDeps } from "../../../lib/routes/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

export function POST(request: NextRequest) {
  return handleEvents(request, eventsRouteDeps());
}
