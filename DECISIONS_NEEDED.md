# Decisions needed

Product calls and conflicts the polish loop found and won't make alone. Newest first. Each
says what the loop does meanwhile.

## 2026-12-21: Dark mode palette (proposal; awaiting your yes)
The bar asks for a deliberate dark mode. GOAL.md §1a has one light palette and treats any
change to the look as your call. The proposal below is built from the existing tokens, plus
two new night surfaces. Contrast ratios were computed with the WCAG formula.

| Role | Light | Dark (proposed) | Text contrast in dark |
| --- | --- | --- | --- |
| Background | Sand `#F4E8D3` | Night `#211C15` (new) | Sand text 13.96:1 |
| Cards | Card `#FBF4E8` | Night card `#2C251C` (new) | Sand text 12.48:1, Dune text 8.90:1 |
| Text, borders | Mocha ink | Sand | n/a |
| Muted text | Mocha green | Dune | 9.95:1 on Night |
| Main action | Watermelon, ink label | Watermelon, Night label | 5.65:1 (better than light's 4.26:1) |
| Highlight | Blush, ink text | Blush, Night text | 11.07:1 |
| Listening screen | Mocha green | Mocha green, Sand text | 5.78:1 |

Shadows become hard offsets in pure black at 60% opacity, so the pixel depth survives on a
dark ground. **Meanwhile:** not built. The site stays light. Bar item 4 notes "dark mode
pending".

## 2026-12-21: Voice-loop targets differ
The bar asks for under 2 s from question to answer and under 1.5 s from tap to first
audio. GOAL.md Phase 3 says a median under 5 s for answers. The 2 s target probably isn't
reachable with Claude plus web search on a phone link, and no real number exists yet,
because this loop runs with stand-ins only. **Meanwhile:** both targets are measured with
stand-ins. The real 20-question run (`answer-latency.yml`, about $1 or less) needs your go.

## 2026-12-21: Native App Store items are out of scope
You chose the web app. The privacy manifest, background-audio entitlement, launch screen,
and Siri and phone-call handling are native iOS (Phase 4, blocked by GOAL.md). **Meanwhile:**
the loop does the web equivalents (manifest, icons, Media Session, interruptions, privacy
page) and lists the native items in LAUNCH_READINESS.md as future work.

## 2026-12-21: Leaked-password protection is off (Supabase)
The Supabase security advisor flags it. It's a dashboard switch (Authentication >
Passwords), so an agent can't change it without touching the production project. It may
need a paid plan. **Meanwhile:** left as is.

## 2026-12-21: Mocha ink on watermelon is 4.26:1
This is already flagged in PROGRESS.md, and the theme test allows it only as large bold text
(the 20 px bold primary button). It stays within WCAG for that size. A slightly deeper
watermelon would let ink pass 4.5:1 at any size. That's a palette change, so it's yours.
**Meanwhile:** unchanged.

## Deleting an account from the app (polish iteration 4, 2026-12-21)

The new privacy page (`/privacy`) has to say how to delete an account. There is no way to do it in the app today. Every table cascades from `auth.users`, so deleting the user removes everything, but nothing in the UI triggers that. The page says, truthfully: "Deleting your account from inside the app is not available yet. Until it is, ask whoever runs your Impartly to delete it."

I did not build a delete flow. It is a new feature that destroys data, and the mission keeps destructive changes for you to decide.

**Your call:**
- (a) Add a "Delete my account" button in Settings: confirm, then a server route deletes the user with the service key. I'd recommend this before a public launch; app stores and most privacy laws expect it.
- (b) Leave it, and add a contact address to the page.
- (c) Leave it as it is.

The page links to GitHub issues for questions, since there's no contact address in the repo. Tell me if you want an email address there instead.

The page also says "This version of Impartly sends no product analytics". That's true now: nothing calls `lib/analytics`. `lib/ui/privacy.test.ts` fails if something starts calling it before the page is updated, which would happen if PR #87 (analytics route) merges first.

## Starting the briefing before it is fully rendered (polish iteration 5, 2026-12-21)

**The problem.** On the first visit of the day, Listen renders every sentence before Play appears. At the iPhone's measured 0.61x real time, a 10-minute briefing means about 16 minutes on the loading screen. That's the biggest gap left in Feel. Later visits the same day play at once from the cache.

**Why I didn't change it.** Run 24 (PROGRESS.md; `lib/briefing/queue.ts`) chose to render the whole briefing first and play it as one file through one `<audio>` element. On iOS Safari, only a media element keeps playing when the phone locks and owns the lock-screen controls, and a source switch can be refused while locked and leaves a gap. GOAL.md Phase 2's "plays as one queue" rests on that. Playing early means giving some of that up, so it's your call.

**Options:**
- **(a) Play in parts.** The first part is the intro and the first newsletter, rendered and played as soon as it's ready. Each later newsletter becomes its own file, switched in at the newsletter boundary. Time to first audio drops to the first newsletter's render (about 1–2 min on the iPhone rather than 16). Risk: iOS may refuse the switch while locked, so the briefing would stop at a newsletter boundary on a locked phone. Needs your real-iPhone lock-screen test before shipping. About one run.
- **(b) Stream one file** with ManagedMediaSource (iOS 17.1+). Each sentence would be encoded to AAC with WebCodecs and appended as it renders. That keeps one element and no gaps, but it's a large new build, and AAC encoding support in Safari's WebCodecs needs checking first. Several runs.
- **(c) Keep it, and make the wait honest.** Show an estimated time left on the loading screen, from the measured render speed. Small, and in scope as polish.
- **(d) Keep it as is.**

**My recommendation:** (c) now, since it's cheap and in scope. Then (a) behind a setting, once you've tried a locked iPhone. I haven't built any of these yet.

## How do new people get an account? (fresh-eyes review, 2026-12-21)

`/login` only signs in. Accounts are created by hand in the Supabase project, and GOAL.md and the README never mention sign-up. That works for you and testers, but not for a public launch.

**Options:**
- (a) Open sign-up with email confirmation (Supabase Auth). Leaked-password protection is still off; see above.
- (b) Invite-only: you add people, and sign-in stays as it is.
- (c) A waitlist page.

Not built; your call.

## Apply the foreign-key index migration in production? (polish iteration 10, 2026-12-21)

PR #99 adds `supabase/migrations/20261221120000_fk_indexes.sql`: six indexes for the composite foreign keys the Supabase performance advisor flagged. It is additive (no table, column, policy or data change; nothing dropped) and the real-Postgres tests pass with it. I have not applied it to the production project: the repo rules keep production changes to you.

- **To apply:** merge #99, then run that one file in the dashboard's SQL editor. Don't use `supabase db push` (see "Don't use `supabase db push`" below). The tables are small, so it takes well under a second.
- **If you'd rather not:** nothing breaks. The cost is slower deletes of feeds, reports and accounts once the tables grow.
- **Also from the advisor:** one unused index. I left it: dropping an index is a destructive change, and it may simply be unused because there are few users so far.

## Daily spending caps: migration applied (2026-12-25)

`supabase/migrations/20261225120000_daily_spend_caps.sql` was applied to production on 2026-12-25 on Thalia's go ("Apply it"), before merging PR #104. Checked there: only the server can call the functions, clients can't read the tables, and a rolled-back trial call was refused past the app-wide cap for both summaries and answers.

**Anyone self-hosting** must apply it before deploying this version. The code makes no paid call when it can't read the count.

The defaults need no Vercel settings. To change them: `MAX_TOTAL_ANSWERS_PER_DAY`, `MAX_SUMMARIES_PER_DAY` and `MAX_TOTAL_SUMMARIES_PER_DAY` (`.env.example`).

## Don't use `supabase db push` on production yet (2026-12-25)

Production's migration history records different version numbers from the file names here, and has no entry for several migrations that are in place (such as `answer_usage`). `db push` could try to run old migrations again. Until the history is repaired (`supabase migration repair`), apply one file at a time.
