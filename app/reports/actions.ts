"use server";

// Server actions for the /reports screen (run 57). Each one confirms the signed-in user with
// Supabase Auth, then hands the (untrusted) arguments to lib/reports/manage.ts, which checks
// them and calls the server-only SQL functions with that user's id. Next.js refuses
// server-action calls whose Origin is not this site.
//
// The page passes these to the client component as props; no client module imports this
// file (lib/supabase/boundary.test.ts checks client import graphs).

import { revalidatePath } from "next/cache";
import { createReport, deleteReport, saveReport } from "../../lib/reports/manage";
import type { CreateOutcome, ReportOutcome } from "../../lib/reports/types";
import { reportsRpc } from "../../lib/reports/deps";
import { createComponentClient, getComponentUser } from "../../lib/supabase/server";

async function signedInUserId(): Promise<string | null> {
  const user = await getComponentUser(await createComponentClient());
  return user?.id ?? null;
}

function revalidate() {
  for (const path of ["/reports", "/listen", "/newsletters", "/settings"]) revalidatePath(path);
}

export async function saveReportAction(reportId: unknown, input: unknown): Promise<ReportOutcome> {
  const userId = await signedInUserId();
  if (!userId) return { ok: false, error: "signed_out" };
  const out = await saveReport(userId, reportId, input, reportsRpc());
  revalidate();
  return out;
}

export async function createReportAction(input: unknown): Promise<CreateOutcome> {
  const userId = await signedInUserId();
  if (!userId) return { ok: false, error: "signed_out" };
  const out = await createReport(userId, input, reportsRpc());
  if (out.ok) revalidate();
  return out;
}

export async function deleteReportAction(reportId: unknown): Promise<ReportOutcome> {
  const userId = await signedInUserId();
  if (!userId) return { ok: false, error: "signed_out" };
  const out = await deleteReport(userId, reportId, reportsRpc());
  revalidate();
  return out;
}
