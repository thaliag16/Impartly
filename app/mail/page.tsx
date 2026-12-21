// Mail connection: connect Gmail (read-only), see the connected mailbox and its status,
// disconnect. Read as the signed-in user under RLS; the token column is not readable.

import Link from "next/link";
import { SiteNav } from "../ui/site-nav";
import { redirect } from "next/navigation";
import { createComponentClient, getComponentUser } from "../../lib/supabase/server";

export const dynamic = "force-dynamic";

const OUTCOMES: Record<string, string> = {
  connected: "Gmail is connected (read-only).",
  denied: "Gmail was not connected: access was not allowed.",
  not_granted: "Gmail was not connected: Google did not grant read-only access. Please try again and allow it.",
  failed: "Something went wrong. Please try again.",
  invalid: "That request was not valid or has expired. Please try again.",
  not_configured: "Gmail sign-in is not set up on this server yet (Google OAuth settings are missing).",
  disconnected: "Gmail is disconnected and its access was revoked.",
  revoke_failed: "Could not reach Google to revoke access, so nothing was removed. Please try again.",
};

const STATUS: Record<string, string> = {
  active: "Connected",
  error: "Needs reconnecting",
  revoked: "Revoked",
};

interface ConnectionRow {
  id: string;
  provider: string;
  account_address: string;
  status: string;
  last_synced_at: string | null;
}

export default async function MailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const client = await createComponentClient();
  const user = await getComponentUser(client);
  if (!client || !user) redirect("/login?next=%2Fmail");

  const params = await searchParams;
  const outcomeKey = Array.isArray(params.gmail) ? params.gmail[0] : params.gmail;
  const outcome = OUTCOMES[outcomeKey ?? ""];
  const { data } = await client
    .from("mail_connections")
    .select("id, provider, account_address, status, last_synced_at")
    .order("created_at");
  const connections = (data ?? []) as ConnectionRow[];

  return (
    <main className="px-page">
      <header className="px-header">
        <Link href="/" className="px-wordmark">
          impartly
        </Link>
      </header>
      <h1 className="px-h1">Mail</h1>
      {outcome ? (
        <p className="px-body" role="status" data-testid="mail-outcome">
          {outcome}
        </p>
      ) : null}
      {connections.length ? (
        <ul className="px-list">
          {connections.map((c) => (
            <li key={c.id}>
              <div className="px-grow">
                <div className="px-body">
                  {c.provider === "gmail" ? "Gmail" : c.provider}: {c.account_address} ({STATUS[c.status] ?? c.status})
                </div>
                <div className="px-note">
                  Last pulled: {c.last_synced_at ? new Date(c.last_synced_at).toUTCString() : "not yet"}
                </div>
              </div>
              {c.provider === "gmail" ? (
                <form method="post" action="/api/mail/gmail/disconnect">
                  <input type="hidden" name="connection_id" value={c.id} />
                  <button type="submit" className="px-btn px-btn-quiet">
                    Disconnect
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-body">No mailbox is connected.</p>
      )}
      {/* What connecting does, before asking (polish, fresh-eyes review 2); the same claims
          as /privacy#mail. */}
      <p className="px-body" data-testid="mail-about">
        Connecting Gmail is optional: Impartly reads your newsletters from their public feeds, so you don&apos;t
        need it. Connected, Impartly also picks up newsletters that arrive in your inbox. Access is read-only: it
        can never send, delete or change your mail, and you can disconnect at any time here. More in{" "}
        <Link href="/privacy#mail">Privacy</Link>.
      </p>
      <p className="px-body">
        {/* A plain link: starting the OAuth flow is a full navigation to Google. */}
        <a href="/api/mail/gmail/connect" className="px-btn" data-testid="connect-gmail">
          {connections.some((c) => c.provider === "gmail") ? "Reconnect Gmail" : "Connect Gmail"} (read-only)
        </a>
      </p>
      <SiteNav />
    </main>
  );
}
