// The /reports screen's server logic (run 57). The server actions in app/reports/actions.ts
// only find the signed-in user and pass the service-role RPC; tests pass a fake. Every
// input arrives from the browser and is checked here (types, lengths, characters, the
// 15-minute times and known zones) before the server-only SQL functions run with that
// user's id (supabase/migrations/20261207160000_reports_manage.sql), which check ownership
// and the free limits again.

import type { Rpc } from "../mail/token-store";
import { isDeliveryTime, isKnownTimezone } from "../schedule/delivery";
import { REPORT_FEEDS_MAX, REPORT_NAME_MAX, type CreateOutcome, type ReportError, type ReportOutcome } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const id = (raw: unknown): string | null => (typeof raw === "string" && UUID.test(raw) ? raw.toLowerCase() : null);

interface Checked {
  name: string;
  deliveryTime: string;
  timezone: string;
}

function checkFields(input: unknown): Checked | null {
  if (!input || typeof input !== "object") return null;
  const { name, deliveryTime, timezone } = input as Record<string, unknown>;
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > REPORT_NAME_MAX || /[\u0000-\u001f\u007f\u2028\u2029]/.test(trimmed)) return null;
  if (!isDeliveryTime(deliveryTime) || !isKnownTimezone(timezone)) return null;
  return { name: trimmed, deliveryTime, timezone };
}

function checkFeedIds(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > REPORT_FEEDS_MAX) return null;
  const out = new Set<string>();
  for (const x of raw) {
    const v = id(x);
    if (!v) return null;
    out.add(v);
  }
  return [...out];
}

/** adminRpc ends its error message with the SQLSTATE in brackets. */
function sqlState(error: unknown): string | null {
  const m = error instanceof Error ? /\(([A-Za-z0-9]{1,10})\)$/.exec(error.message) : null;
  return m ? m[1] : null;
}

function errorFor(error: unknown, limit: ReportError): ReportError {
  const state = sqlState(error);
  if (state === "IMP01") return limit;
  if (state === "22023") return "not_found";
  return "failed";
}

/** Saves a report: its newsletters first (the step the free limit can refuse), then its name, time and zone. */
export async function saveReport(userId: string, rawReportId: unknown, input: unknown, rpc: Rpc): Promise<ReportOutcome> {
  const reportId = id(rawReportId);
  const fields = checkFields(input);
  const feedIds = fields ? checkFeedIds((input as Record<string, unknown>).feedIds) : null;
  if (!reportId || !fields || !feedIds) return { ok: false, error: "invalid_input" };
  try {
    await rpc("reports_set_feeds", { p_user_id: userId, p_report_id: reportId, p_feed_ids: feedIds });
    const ok = await rpc("reports_update", {
      p_user_id: userId,
      p_report_id: reportId,
      p_name: fields.name,
      p_delivery_time: fields.deliveryTime,
      p_timezone: fields.timezone,
    });
    return ok === true ? { ok: true } : { ok: false, error: "not_found" };
  } catch (error) {
    return { ok: false, error: errorFor(error, "free_limit") };
  }
}

/** A new, empty report (paid; the free plan's one report is refused in SQL). */
export async function createReport(userId: string, input: unknown, rpc: Rpc): Promise<CreateOutcome> {
  const fields = checkFields(input);
  if (!fields) return { ok: false, error: "invalid_input" };
  try {
    const created = await rpc("reports_create", {
      p_user_id: userId,
      p_name: fields.name,
      p_delivery_time: fields.deliveryTime,
      p_timezone: fields.timezone,
    });
    const newId = id(created);
    return newId ? { ok: true, id: newId } : { ok: false, error: "failed" };
  } catch (error) {
    return { ok: false, error: errorFor(error, "report_limit") };
  }
}

/** Deletes a report other than the first; its newsletters in no other report move to the first. */
export async function deleteReport(userId: string, rawReportId: unknown, rpc: Rpc): Promise<ReportOutcome> {
  const reportId = id(rawReportId);
  if (!reportId) return { ok: false, error: "invalid_input" };
  try {
    const ok = await rpc("reports_delete", { p_user_id: userId, p_report_id: reportId });
    return ok === true ? { ok: true } : { ok: false, error: "not_found" };
  } catch (error) {
    return { ok: false, error: errorFor(error, "failed") };
  }
}
