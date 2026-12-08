// Shapes and messages for the /reports screen (run 57). Pure and browser-safe: the client
// component imports this file; the server logic is in ./manage.ts.

export const REPORT_NAME_MAX = 60;
export const REPORT_FEEDS_MAX = 200;

export type ReportError = "invalid_input" | "free_limit" | "report_limit" | "not_found" | "failed" | "signed_out";

export type ReportOutcome = { ok: true } | { ok: false; error: ReportError };
export type CreateOutcome = { ok: true; id: string } | { ok: false; error: ReportError };

/** What the form sends when saving a report. */
export interface ReportInput {
  name: string;
  deliveryTime: string;
  timezone: string;
  feedIds: string[];
}

/** One report as the screen shows it. */
export interface ReportView {
  id: string;
  name: string;
  deliveryTime: string;
  timezone: string;
  feedIds: string[];
  /** The oldest report: it cannot be deleted, and its time is the settings screen's. */
  first: boolean;
}

export interface NewsletterChoice {
  id: string;
  title: string;
}

export const REPORT_ERROR_MESSAGES: Record<ReportError, string> = {
  invalid_input: "Check the name (1 to 60 characters), the time and the time zone.",
  free_limit: "The free plan includes up to 3 newsletters. Untick one to add another.",
  report_limit: "The free plan includes one report.",
  not_found: "That report or newsletter is no longer there. Reload the page.",
  failed: "Could not save. Try again.",
  signed_out: "You are signed out. Sign in again to save.",
};
