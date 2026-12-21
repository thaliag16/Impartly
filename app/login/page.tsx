// Sign in with the email and password of a user created in the Supabase project.
// The form posts to /auth/sign-in (server-side); nothing here runs Supabase in the browser.

import Link from "next/link";
import { safeNextPath } from "../../lib/auth/access";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  invalid: "That email and password did not match an account.",
  not_configured: "Sign-in is not set up on this server yet (Supabase settings are missing).",
  unavailable: "Sign-in is unavailable right now. Please try again.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const next = safeNextPath(one(params.next));
  const error = ERRORS[one(params.error) ?? ""];
  // The first screen anyone sees, so it wears the pixel system like the rest (polish
  // iteration 2): the wordmark, themed fields, and Sign in as the one watermelon action.
  return (
    <main className="px-page">
      <header className="px-header">
        <span className="px-wordmark">impartly</span>
      </header>
      <div className="px-field">
        <span className="px-label px-muted">Welcome back</span>
        <h1 className="px-h1">Sign in to Impartly</h1>
        <p className="px-body">Your newsletters, read to you.</p>
      </div>
      {error ? (
        <p className="px-alert" role="alert" data-testid="login-error">
          {error}
        </p>
      ) : null}
      <form method="post" action="/auth/sign-in" className="px-card px-field">
        <input type="hidden" name="next" value={next} />
        <div className="px-field">
          <label htmlFor="login-email" className="px-label">
            Email
          </label>
          <input id="login-email" className="px-input" name="email" type="email" autoComplete="email" required />
        </div>
        <div className="px-field">
          <label htmlFor="login-password" className="px-label">
            Password
          </label>
          <input id="login-password" className="px-input" name="password" type="password" autoComplete="current-password" required />
        </div>
        <button type="submit" className="px-btn px-btn-primary">
          Sign in
        </button>
      </form>
      <p className="px-note">
        <Link href="/privacy">Privacy</Link>: what Impartly keeps and sends.
      </p>
    </main>
  );
}
