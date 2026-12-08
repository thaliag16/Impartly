import "server-only";

// What the /reports screen shows (run 57): the signed-in user's reports, which newsletters
// each holds, all their newsletters, and their plan. Read with the user's own client under
// RLS (their rows only). Null when a read fails.

import type { SupabaseClient } from "@supabase/supabase-js";
import { fromDbTime } from "../schedule/delivery";
import type { NewsletterChoice, ReportView } from "./types";

export interface ReportsScreen {
  paid: boolean;
  reports: ReportView[];
  newsletters: NewsletterChoice[];
}

export async function loadReportsScreen(client: SupabaseClient): Promise<ReportsScreen | null> {
  const [reportsRes, linksRes, feedsRes, tierRes] = await Promise.all([
    client.from("reports").select("id, name, delivery_time, timezone, created_at").order("created_at"),
    client.from("report_feeds").select("report_id, feed_id"),
    client.from("web_feeds").select("id, title, created_at").order("created_at"),
    client.from("account_tiers").select("tier"),
  ]);
  if (reportsRes.error || linksRes.error || feedsRes.error || tierRes.error) return null;

  const links = (linksRes.data ?? []) as { report_id: string; feed_id: string }[];
  const rows = ((reportsRes.data ?? []) as { id: string; name: string; delivery_time: string; timezone: string; created_at: string }[])
    .slice()
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const reports: ReportView[] = [];
  for (const [i, r] of rows.entries()) {
    const deliveryTime = fromDbTime(r.delivery_time);
    if (!deliveryTime) return null;
    reports.push({
      id: r.id,
      name: r.name,
      deliveryTime,
      timezone: r.timezone,
      feedIds: links.filter((l) => l.report_id === r.id).map((l) => l.feed_id),
      first: i === 0,
    });
  }
  const newsletters = ((feedsRes.data ?? []) as { id: string; title: string }[]).map((f) => ({ id: f.id, title: f.title }));
  return { paid: (tierRes.data ?? [])[0]?.tier === "paid", reports, newsletters };
}
