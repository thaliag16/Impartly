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
import type { GmailRouteDeps } from "./gmail";
import { answerQuestion, createAnswerClient } from "../answer/claude";
import { searchCapFromEnv } from "../answer/prompt";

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
      const issue = await rc.client
        .from("newsletters")
        .select("id, user_id, feed_id, sender_name, sender_address, subject")
        .eq("id", newsletterId)
        .eq("user_id", userId)
        .maybeSingle();
      if (issue.error || !issue.data || issue.data.user_id !== userId) return null;
      const [summary, feed] = await Promise.all([
        rc.client
          .from("summaries")
          .select("summary_text, created_at")
          .eq("newsletter_id", newsletterId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        issue.data.feed_id
          ? rc.client.from("web_feeds").select("title").eq("id", issue.data.feed_id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);
      const text = typeof summary.data?.summary_text === "string" ? summary.data.summary_text.trim() : "";
      if (summary.error || !text) return null;
      const name = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
      return {
        source: (name(feed.data?.title) ?? name(issue.data.sender_name) ?? name(issue.data.sender_address) ?? "the newsletter").slice(0, 500),
        subject: String(issue.data.subject ?? "").slice(0, 1_000),
        summary: text.slice(0, 20_000),
      };
    },
    answerer() {
      const key = env.ANTHROPIC_API_KEY?.trim();
      if (!key) return null;
      const client = createAnswerClient(key);
      const maxSearches = searchCapFromEnv(env.MAX_SEARCHES_PER_ANSWER);
      return (question, ctx, options) => answerQuestion(question, ctx, { ...options, client, maxSearches });
    },
  };
}
