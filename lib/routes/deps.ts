import "server-only";

// Real dependencies for the Gmail routes: Supabase Auth for the user, Google OAuth from
// env, the Vault token store on the service-role client, and the user's own connection
// read under RLS with the user's session (not the service role).

import { googleOAuthFromEnv } from "../mail/gmail/oauth";
import { createVaultTokenStore } from "../mail/token-store";
import type { MailProvider } from "../mail/types";
import { adminRpc, createAdminClient } from "../supabase/admin";
import { createRequestClient, getRequestUser } from "../supabase/request-client";
import type { AnswerRouteDeps } from "./answer";
import { createEventLimiter, type EventsRouteDeps } from "./events";
import { analyticsConfig, captureEvent } from "../analytics/posthog";
import type { GmailRouteDeps } from "./gmail";
import { answerQuestion, createAnswerClient } from "../answer/claude";
import { fakeAnswerEnabled, fakeAnswerer } from "../answer/fake-answerer";
import { answersPerDayFromEnv, searchCapFromEnv } from "../answer/prompt";

export function gmailRouteDeps(): GmailRouteDeps {
  return {
    getUser: async (request) => getRequestUser(createRequestClient(request)),
    oauth: () => googleOAuthFromEnv(),
    tokenStore: () => createVaultTokenStore(adminRpc(createAdminClient())),
    async ownedConnection(request, userId, connectionId) {
      const rc = createRequestClient(request);
      if (!rc) return null;
      const { data, error } = await rc.client
        .from("mail_connections")
        .select("id, provider, user_id")
        .eq("id", connectionId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error || !data || data.user_id !== userId) return null;
      return { id: String(data.id), provider: data.provider as MailProvider };
    },
  };
}

// Real dependencies for /api/answer: Supabase Auth for the user; the newsletter, its
// newest summary and its feed's name read with the user's own session (RLS), never the
// service role; the Claude provider when ANTHROPIC_API_KEY is set.
export function answerRouteDeps(env: Record<string, string | undefined> = process.env): AnswerRouteDeps {
  return {
    getUser: async (request) => getRequestUser(createRequestClient(request)),
    async newsletter(request, userId, newsletterId) {
      const rc = createRequestClient(request);
      if (!rc) return null;
      // Plain filtered reads (no .single()), each limited to the user's own rows by RLS.
      const issueRead = await rc.client
        .from("newsletters")
        .select("id, user_id, feed_id, sender_name, sender_address, subject")
        .eq("id", newsletterId)
        .limit(1);
      const issue = (issueRead.data ?? [])[0];
      if (issueRead.error || !issue || issue.user_id !== userId) return null;
      const [summaryRead, feedsRead] = await Promise.all([
        rc.client.from("summaries").select("summary_text, created_at").eq("newsletter_id", newsletterId).order("created_at", { ascending: false }).limit(1),
        issue.feed_id ? rc.client.from("web_feeds").select("id, title") : Promise.resolve({ data: [], error: null }),
      ]);
      const summary = (summaryRead.data ?? [])[0];
      const text = typeof summary?.summary_text === "string" ? summary.summary_text.trim() : "";
      if (summaryRead.error || !text) return null;
      const feed = ((feedsRead.data ?? []) as { id: string; title: unknown }[]).find((f) => f.id === issue.feed_id);
      const name = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
      return {
        source: (name(feed?.title) ?? name(issue.sender_name) ?? name(issue.sender_address) ?? "the newsletter").slice(0, 500),
        subject: String(issue.subject ?? "").slice(0, 1_000),
        summary: text.slice(0, 20_000),
      };
    },
    answerer() {
      if (fakeAnswerEnabled(env)) return fakeAnswerer;
      const key = env.ANTHROPIC_API_KEY?.trim();
      if (!key) return null;
      const client = createAnswerClient(key);
      const maxSearches = searchCapFromEnv(env.MAX_SEARCHES_PER_ANSWER);
      return (question, ctx, options) => answerQuestion(question, ctx, { ...options, client, maxSearches });
    },
    async takeAnswer(userId) {
      // The test stand-in costs nothing and the e2e fake database has no answer_take.
      if (fakeAnswerEnabled(env)) return { allowed: true, used: 0 };
      const cap = answersPerDayFromEnv(env.MAX_ANSWERS_PER_DAY);
      const r = (await adminRpc(createAdminClient())("answer_take", { p_user_id: userId, p_cap: cap })) as {
        allowed?: unknown;
        used?: unknown;
      } | null;
      if (!r || typeof r.allowed !== "boolean") throw new Error("answer_take returned no result");
      return { allowed: r.allowed, used: Number(r.used) || 0 };
    },
  };
}

// Run 64: 120 events a minute per user per server instance; far above real listening.
const eventLimiter = createEventLimiter({ max: 120, windowMs: 60_000 });

export function eventsRouteDeps(env: Record<string, string | undefined> = process.env): EventsRouteDeps {
  return {
    getUser: async (request) => getRequestUser(createRequestClient(request)),
    config: () => analyticsConfig(env),
    capture: (config, userId, input) => captureEvent(config, userId, input),
    allow: eventLimiter,
  };
}
