import "server-only";
import type { NextRequest } from "next/server";
import { handleAnswer } from "../../../lib/routes/answer";
import { answerRouteDeps } from "../../../lib/routes/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// One answer: a search or two plus a short reply; well under this.
export const maxDuration = 30;

export function POST(request: NextRequest) {
  return handleAnswer(request, answerRouteDeps());
}
