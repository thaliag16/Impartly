// Privacy, in plain words (polish iteration 4). Public (lib/auth/access.ts) and static: it is
// linked from sign-in, so it opens before anyone has an account.
//
// Every sentence here is a claim about the code, so each section names where that is true.
// When one of those changes, change this page in the same pull request.
// lib/ui/privacy.test.ts fails if analytics starts being sent without this page saying so.
import Link from "next/link";

export const dynamic = "force-static";

export const metadata = { title: "Privacy · Impartly" };

export default function PrivacyPage() {
  return (
    <main className="px-page">
      <header className="px-header">
        <Link href="/" className="px-wordmark">
          impartly
        </Link>
      </header>
      <div className="px-field">
        <span className="px-label px-muted">In plain words</span>
        <h1 className="px-h1">Privacy</h1>
        <p className="px-body">
          What Impartly keeps, what it sends, and where. Impartly is open source and can be run by anyone, so this page
          describes what the code does. Whoever runs the copy you use chooses where it is hosted and which summary model it
          uses.
        </p>
      </div>

      {/* app/listen/player-view.tsx: getUserMedia only inside ask(); recordQuestion caps at 10 s;
          stt.transcribe runs Moonshine in the browser; the samples are never uploaded or stored. */}
      <section id="voice" className="px-card px-field">
        <h2 className="px-h2">Your voice</h2>
        <p className="px-body">
          The microphone opens only after you tap Ask, and closes when you stop talking, or after 10 seconds at most.
          Your words are turned into text on your device. The recording never leaves your device and is not kept.
        </p>
      </section>

      {/* lib/routes/answer.ts and lib/answer/claude.ts: the question text and that newsletter's
          summary go to the Claude API with web search as the only tool; nothing writes the
          question or the answer anywhere; public.answer_usage holds a count per day. */}
      <section id="questions" className="px-card px-field">
        <h2 className="px-h2">Your questions</h2>
        <p className="px-body">
          To answer, Impartly sends Anthropic&apos;s Claude the text of your question and the summary you were listening
          to. Claude may search the web for the answer. Impartly does not keep your questions or the answers. It counts how many
          questions you asked each day, for the daily limit.
        </p>
      </section>

      {/* lib/sources/web: public feeds and archives only, robots.txt checked; lib/summarizer:
          the summary model the operator configures; public.summary_usage holds the model name and counts. */}
      <section id="newsletters" className="px-card px-field">
        <h2 className="px-h2">Your newsletters</h2>
        <p className="px-body">
          Impartly reads the newsletters you pick from their public feeds and archives, and respects each site&apos;s
          robots.txt. It never gets around a paywall or a sign-in. Their text is sent to the summary model to write your
          briefing. Your picks, summaries and delivery time are stored in your account, where only you can read them.
        </p>
      </section>

      {/* lib/briefing: Kokoro renders in the browser (WebGPU or WASM); clips sit in the
          browser's cache; public.render_log holds timings, the render path and a coarse device
          class, with no text, user agent, IP address or screen size. */}
      <section id="speech" className="px-card px-field">
        <h2 className="px-h2">The spoken briefing</h2>
        <p className="px-body">
          The briefing is read aloud by a voice model that runs on your device, and the audio is kept in your
          browser&apos;s storage. To keep it fast, Impartly records how long it took to make, and whether your device is
          a phone or a computer. That record holds no text from your newsletters.
        </p>
      </section>

      {/* lib/mail: the gmail.readonly scope only (lib/mail/mail-boundary.test.ts); tokens in
          Supabase Vault; /mail disconnects. */}
      <section id="mail" className="px-card px-field">
        <h2 className="px-h2">Your email, if you connect it</h2>
        <p className="px-body">
          Connecting Gmail is optional. Impartly asks for read-only access: it can never send, delete or change your
          mail. Its access key is kept encrypted, and you can disconnect at any time on the Mail page.
        </p>
      </section>

      {/* lib/analytics exists but nothing sends events yet; lib/ui/privacy.test.ts checks that. */}
      <section id="analytics" className="px-card px-field">
        <h2 className="px-h2">Analytics and ads</h2>
        <p className="px-body">
          This version of Impartly sends no product analytics, shows no ads, and sells nothing about you to anyone.
        </p>
      </section>

      {/* Supabase Auth: email and password. No delete-account flow yet (DECISIONS_NEEDED.md). */}
      <section id="account" className="px-card px-field">
        <h2 className="px-h2">Your account</h2>
        <p className="px-body">
          Your account is your email address and a password, kept by the sign-in service. Deleting your account from
          inside the app is not available yet. Until it is, ask whoever runs your Impartly to delete it, and everything
          in it goes with it.
        </p>
      </section>

      <p className="px-note">
        Questions about this page, or found something it gets wrong? Open an issue on{" "}
        <a href="https://github.com/thaliag16/Impartly">Impartly&apos;s GitHub</a>.
      </p>
    </main>
  );
}
