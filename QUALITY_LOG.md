# Quality log

The polish loop's scorecard. The bar has 8 items, each scored 0–10 against the **web app**
(Thalia, 2026-12-21: "lets make this a web app"; native iOS stays Phase 4). Every score cites
evidence. Paid model calls are off for this loop (stand-ins only), so real-model numbers are
listed as open, not guessed. Open product calls are in `DECISIONS_NEEDED.md`.

## Iteration 0: audit (2026-12-21, branch `polish/audit-0`, base `main` @ 613433c)

### Checks

| Check | Result |
| --- | --- |
| `npm run build` | pass (6 s) |
| `npm run typecheck` | pass (a first run failed on a stale `.next/types` from another branch; clean after the build) |
| `npm run lint` | pass, 0 warnings |
| `npm test` with local Postgres | **1510 / 1510** pass, 83 files |
| `npm run test:e2e` | **65 / 66**. The one failure is `settings.e2e.ts` "works from the keyboard alone". It is known to fail on macOS only (native select ArrowDown) and passes on Linux CI. |
| `npm run scan:secrets` | 0 findings |
| `npm run eval:summaries` | not run (paid). Last real run: 100% (20/20), injection 5/5 (run 27, PR #42) |
| `bench:render` | not rerun locally. CI baseline 10.433 calibrated; last CI 9.628 |
| CI on `main` | green (Checks run 49363744550) |
| Supabase security advisor | No RLS gaps. Two `private` tables have RLS and no policy, which is deny-all as designed. **Leaked-password protection is off** (a dashboard setting). |
| Supabase performance advisor | 6 unindexed composite foreign keys (info level); 1 unused index |

### Page walk (production build, fake auth, stand-in renderer, 375×812 and 1280×800)

Script and screenshots are in the session scratchpad, not committed.

| Page | Load (local) | Layout shift | Long tasks | axe (WCAG 2.2 AA) | Reflow at 320 px | Targets < 44 px |
| --- | --- | --- | --- | --- | --- | --- |
| `/login` | 550 ms | 0.003 | 0 | 0 | ok | 0 |
| `/` | 545 ms | 0 | 0 | 0 | ok | 0 |
| `/newsletters` | 533 ms | 0 | 0 | 0 | ok | 0 |
| `/reports` | 549 ms | 0 | 0 | 0 | ok | 0 |
| `/settings` | 549 ms | 0 | 0 | 0 | ok | 0 |
| `/settings/listening` | 546 ms | 0 | 0 | 0 | ok | 0 |
| `/listen` | 560 ms | 0.012 | 0 | 0 | ok | 0 |
| `/mail` | 515 ms | 0 | 0 | 0 | ok | **1** ("Connect Gmail" link, 200×21) |

Further measurements:
- **Text size:** with the root font size set to 200%, body text stays at 16 px on every page, because the type scale is in `px`. Text ignores the reader's own text-size setting. Browser zoom still reflows.
- **Offline:** reloading `/listen` offline shows the browser's own `ERR_INTERNET_DISCONNECTED` page. There is no offline page.
- **Newsletters → Listen:** after adding a newsletter, "Get my briefing now" took **4.3 s** to reach `/listen` with the stand-in pull. It waits on `briefNow()` (budget 50 s, `maxDuration` 60 s) before navigating. `/listen` then shows "No new newsletters since your last briefing" as a 0:02 "briefing" in the full player, with a second "Get my briefing now" button under it.
- **Tap to first audio:** once audio is prepared, Play → `playing` takes **< 1 ms**. But `PlayerView` renders **every** sentence (`prepareClips` over the whole script) before Play is enabled. At the iPhone's measured 0.61× real time (4 threads), a 10-minute briefing would be ready after about 16 minutes. Cached reloads are immediate.
- **Answer latency:** only the stand-in has been measured (CI models job). The real median over 20 questions is still open (paid run).
- **Mic loop:** the e2e tests pass for "nothing plays while the mic is open", the Bell at start and end, and resume on the same sentence.

### Scores

| # | Bar item | Score | Evidence |
| --- | --- | --- | --- |
| 1 | Feel | **6** | Layout shift ≤ 0.012 and no long tasks on every page; ~550 ms local loads. Against that: the 4.3 s (up to 60 s) blocking hop from Newsletters to Listen, and the full-briefing render before Play. No transition jank was found because there are almost no transitions. |
| 2 | Voice loop | **4** | Play responds in < 1 ms once ready, and the mic/Bell/resume tests pass. But first audio waits for the whole render (about 16 min for a 10-min briefing on iPhone, uncached), and answer latency is unmeasured on the real model. The bar's < 2 s target and GOAL.md's < 5 s are both unproven. |
| 3 | Reliability | **6** | 1510 unit + 65/66 e2e green; error text exists on Listen and Newsletters. Offline shows the browser's error page. The empty Listen state is a fake 2-second player. Blocking pulls leave the user waiting on the wrong screen. |
| 4 | Design | **5** | Tokens live in one file, enforced by `lib/ui/theme.test.ts`, and no hard-coded hex values on shipped screens. Against that: **`/login` is unstyled** (browser-default inputs and a grey system button) and it's the first screen. Home differs from the mockup (no "Today" briefing card, no "In today's mix", a flat 5-button nav) and shows a dev link, "Open the audio test" (`/spike`, which has hard-coded hex). Silkscreen is used for full sentences on Home and Newsletters (GOAL.md: Silkscreen is for labels and times). The waveform fills only half the width on desktop. There's no dark mode (proposal in DECISIONS_NEEDED). |
| 5 | Accessibility | **7** | 0 axe violations on 8 pages; reflow fine at 320 px; reduced motion handled in `theme.css` and `loading-screen.tsx`; the switch and remove controls are labelled. Against that: px type ignores text-size settings, one target is 21 px tall, and long all-caps pixel text hurts readability. |
| 6 | Summaries | **8** | Real eval 100% (20/20) and injection 5/5 in CI. The grader checks key facts, no outside facts, length, speakability and injection. Not rerun this loop (stand-ins only). Traceability is enforced by the grader, but no source span is shown to the listener. |
| 7 | Security & cost | **8** | RLS on every table, with a second-user test and the advisor confirming it. Secret scan clean. Site-wide headers (PR #88). Answers capped at 10/day per user, with searches per answer capped. Costs: summaries about $0.0001 each (run 27); each answer about $0.011; device render logged in `render_log`. Gaps: leaked-password protection is off; the Gmail OAuth routes are sign-in-only with no rate limit (low risk). |
| 8 | Web launch readiness | **3** | No web app manifest, icons, `apple-touch-icon` or `theme-color`. No offline page or privacy page. No explanation before the mic permission prompt. Unstyled sign-in. A dev link on Home. |

### Screen-flow map (Thalia: "if i click on my newsletters and click continue it go to listen")

| Screen | Primary action today | Back / out | Problem |
| --- | --- | --- | --- |
| `/login` | Sign in → `?next=` | none | unstyled |
| `/` | Pick newsletters, or Listen to your briefing | n/a | 5 secondary buttons with equal weight, including a dev test |
| `/newsletters` | Find → Add, then a "Ready to listen?" card, "Get my briefing now" | wordmark, Reports, Delivery time | the Continue step blocks for up to 60 s; the card sits mid-page above the list |
| `/listen` | Play / Ask | back arrow → `/` | when empty: a fake 2-second player plus a second "Get my briefing now" |
| `/settings`, `/settings/listening`, `/reports` | Save | wordmark and nav | ok |
| `/mail` | Connect Gmail | | small target |

### Backlog (ranked toward a new user's first 60 seconds)

1. **Newsletters → Continue → Listen, at once.** One watermelon Continue goes straight to `/listen`. `/listen` prepares the briefing itself (pull, summarize, render) with progress, and never shows a fake player when empty. Test: a journey e2e where the URL is `/listen` within 1 s, then the preparing state, then Play.
2. **Style `/login`** with the pixel system (wordmark, `px-` inputs, primary button). Test: axe plus a token-class assertion.
3. **Home hierarchy.** Drop the dev "Open the audio test" link from Home (keep `/spike` reachable by URL). One primary action, then a short secondary nav.
4. **Silkscreen only for labels:** sentences in DM Sans. Test: no element with more than 40 characters of text in Silkscreen.
5. **Play before the whole render:** start when the first newsletter's clips are ready, and render the rest ahead of the playhead. Test: with the stand-in renderer delayed, Play is enabled after N clips, not all.
6. **Web manifest, icons, `theme-color`, `apple-touch-icon`, offline page.**
7. **`rem` type scale and spacing tokens**, so text follows the reader's text size. Test: body text doubles at a 200% root size.
8. `/mail` "Connect Gmail" target ≥ 44 px; waveform full width on desktop.
9. A privacy page and a short "why the mic" line before the first permission prompt.
10. A migration file indexing the 6 composite foreign keys (additive; applying it in production is Thalia's call).

Next: iteration 1, item 1 (screen flow).

## Iteration 1: screen flow (2026-12-21, branch `polish/screen-flow`, stacked on `polish/audit-0`)

Picked: backlog item 1, Thalia's ask: "if i click on my newsletters and click continue it go to listen".

- **Test first:** `e2e/journey.e2e.ts`, 7 tests. Before the fix, 2 failed for the right reasons: no Continue button on `/newsletters`, and `/mail` had no link home. The other 5 pages already linked home.
- **Changed:**
  - `/newsletters`: "Get my briefing now" is now **Continue to Listen**. It opens `/listen?prepare=1` at once and no longer waits on the pull.
  - `/listen`: with nothing to play it shows its own empty screen (`EmptyBriefing` in `app/listen/empty-offer.tsx`), not a 0:02 player with Play and Ask over "No new newsletters". Arriving from Continue, the pull starts by itself, so nobody presses "get my briefing" twice.
  - `/mail`: the pixel layout, a wordmark link home, and the Connect link as a 44 px button.
  - `BackIcon` moved to `app/ui/icons.tsx`. The home copy now matches the new flow.
- **Existing test updated (tighter, not looser):** `newsletters.e2e.ts` now asserts the "Continue to Listen" label and that the URL is `/listen?prepare=1` within 5 s (it was `/listen` within 30 s).
- **Metric:**
  - Continue → Listen heading went from **4,300 ms to a median of 50 ms** (5 runs: 78, 51, 49, 49, 50; stand-in pull, local build). With real newsletters the old wait could reach 60 s; that wait now happens on Listen, with a status line.
  - Targets under 44 px went from 1 to **0** on every page.
- **Checks:** typecheck, lint and secret scan pass. Unit and DB 1510/1510. UI **72/73**; the one failure is the same macOS-only keyboard test.

| # | Item | Before | After | Why |
| --- | --- | --- | --- | --- |
| 1 | Feel | 6 | **7** | the blocking hop is gone (50 ms) |
| 3 | Reliability | 6 | **7** | no player over an empty briefing; no dead-end screen |
| 5 | Accessibility | 7 | 7 | 0 small targets; px type is still open |
| others | | | unchanged | |

Next: iteration 2, a styled `/login` and the Home hierarchy (backlog items 2 and 3).

## Iteration 2: sign-in and Home (2026-12-21, branch `polish/login-home`, stacked on `polish/screen-flow`)

Picked: backlog items 2, 3 and 4. These are the first things a new user sees: the sign-in screen, Home, and long sentences set in the pixel label font.

- **Test first:** `e2e/look.e2e.ts`, 10 tests. Before the fix, 5 failed for the right reasons:
  - `/login` had no wordmark, unthemed inputs and a grey system button, and its error wasn't a themed alert.
  - Silkscreen sentences on Home ("Ready every day at your delivery time…") and on Newsletters ("Catalog names, a domain, or a feed address" and "Free plan: up to 3 newsletters. 1 of 3 on.").
  - Home linked to `/spike`.
- **Changed:**
  - `/login` uses the pixel system: the wordmark, a "Welcome back" label, `px-input` fields in a card, a watermelon Sign in, and the error in `px-alert`. The heading "Sign in to Impartly" is unchanged, so `auth.e2e.ts` still holds.
  - New `.px-note` in `app/theme.css` (DM Sans 14 px, mocha green) for help and status lines. It replaces Silkscreen on Home's steps and the picker's hint and plan line.
  - Home no longer links to "Open the audio test". `/spike` still works by URL for testing.
- **Metric:**
  - Silkscreen text runs over 40 characters, across 8 screens: **4 → 0**.
  - Styled inputs and buttons on `/login`: 0 of 3 → 3 of 3.
  - Dev links on Home: 1 → 0.
  - axe: still 0 violations.
- **Checks:** typecheck, lint and secret scan pass; theme unit tests 23/23. Unit and DB 1510/1510. UI **83/84**; the one failure is the known macOS-only keyboard test.

| # | Item | Before | After | Why |
| --- | --- | --- | --- | --- |
| 4 | Design | 5 | **6** | the first screen is on-brand; labels vs reading text follows GOAL.md. Still open: Home vs the mockup ("Today" card, today's mix), dark mode, desktop waveform |
| 5 | Accessibility | 7 | 7 | long all-caps runs gone; px type still ignores text size |
| 8 | Web launch readiness | 3 | **4** | styled sign-in, no dev link; still no manifest, offline page or privacy page |

Next: iteration 3, the web app manifest, icons, `theme-color` and an offline page (backlog item 6).

## Iteration 3: installable web app and offline screen (2026-12-21, branch `polish/installable`, stacked on `polish/login-home`)

Picked: backlog item 6. Thalia asked to "make this a web app", and an app on the home screen needs a manifest, icons and a theme colour. It also needs to fail gracefully with no signal (a common case when listening on the move).

- **Test first:** `e2e/install.e2e.ts`, 4 tests, all failing before the fix:
  - no manifest (sign-in redirect, 303);
  - no manifest link or theme colour in the page;
  - no service worker;
  - the browser's own offline error page.
- **Changed:**
  - `app/manifest.ts`: name, standalone display, sand background and theme colour, 192 and 512 px icons.
  - `app/icon.tsx`, `app/apple-icon.tsx`, `app/ui/app-icon.tsx`: a pixel sound wave (sand bars, watermelon centre, on mocha green), generated by `next/og` at build time, which comes with Next. No new dependency.
  - `lib/ui/tokens.ts`: reads colours from `app/theme.css`, so none of the above holds a colour of its own. The theme test still finds no hex outside the theme.
  - `app/layout.tsx`: theme colour, `appleWebApp`, registers the worker.
  - `/offline` and `public/sw.js`:
    - The worker handles page navigations only. When one fails, it shows the themed offline screen with a "Try again" link back to the address.
    - It caches only that page and the hashed build files it needs. It never caches pages, API answers or audio.
  - `lib/auth/access.ts`: the manifest, icons, worker and offline page are public, matched exactly (unit-tested against look-alikes). `sw.js` is served `no-cache`.
- **Metric:**

  | Check | Before | After |
  | --- | --- | --- |
  | Install checks (manifest, icons at their real sizes, theme colour, apple-touch-icon) | 0/4 | 4/4 |
  | Offline navigation | browser error page | Impartly offline screen, themed, with a working Try again |

- **Checks:** typecheck, lint and secret scan pass. Unit and DB tests: 1514/1514 (4 new).
- **UI tests:** a full run gave 82/87 while the machine was overloaded (load average 8–13; unit tests timed out in the same run). On re-run, spike and install pass 9/9, and the spike test passes with the service worker on or off, so the worker didn't cause those failures. The known macOS-only keyboard test still fails. CI on Linux is the real check.

| # | Item | Before | After | Why |
| --- | --- | --- | --- | --- |
| 3 | Reliability | 7 | **7** | offline no longer dead-ends; a briefing in progress still needs the network to render |
| 4 | Design | 6 | **7** | branded home-screen icon, status bar matches the page |
| 8 | Web launch readiness | 4 | **6** | installable, offline screen; still no privacy page or mic explainer |

Not verified: "Add to Home Screen" on a real iPhone (the listing for Thalia).
Next: iteration 4, a privacy page and the mic explainer (backlog item 9).

## Iteration 4: privacy page and mic explainer (2026-12-21, branch `polish/privacy`, stacked on `polish/installable`)

Picked: backlog item 9. A launch needs a privacy page, and the first tap on Ask opened the browser's mic prompt with no word from Impartly about what it would do.

- **Test first:** `e2e/privacy.e2e.ts`, 5 tests. Before the fix, 4 failed:
  - `/privacy` redirected to sign-in;
  - sign-in and Home had no Privacy link;
  - Listen had no mic note;
  - a refused mic said only "not available".
  The fifth test ("once allowed, the note is gone") passed trivially before the note existed.
- **Changed:**
  - `/privacy`: public and static, 7 plain-language sections (voice, questions, newsletters, spoken briefing, mail, analytics, account). Each claim has a source comment naming the code that makes it true. I checked these before writing:
    - The mic opens only inside Ask and is capped at 10 s.
    - Moonshine runs in the browser and the recording is never uploaded.
    - Questions and answers are never stored; `answer_usage` holds a count per day.
    - Gmail uses `gmail.readonly` only, with tokens in Vault.
    - `render_log` holds timings and a coarse device class, with no text.
    - Nothing calls `lib/analytics`.
  - `lib/ui/privacy.test.ts`: fails if analytics starts being sent while the page says none is.
  - Privacy links on sign-in and Home.
  - Listen: until the mic is allowed, a note under Ask says "only after you tap Ask, for up to 10 seconds… text on this device", links to `/privacy#voice`, and is tied to Ask by `aria-describedby`. A refused mic now says how to allow it. A missing mic says to connect one.
- **Metric:**

  | Check | Before | After |
  | --- | --- | --- |
  | Launch items present (privacy page, linked from sign-in, mic explained before the prompt, refusal says how to fix) | 0/4 | 4/4 |

  axe still finds 0 violations, including on `/privacy`.
- **Caught on the way:** the model-boundary test (`lib/summarizer/summarizer.test.ts`) flagged a source comment on the page that named the summary model's env var. I reworded the comment; the test is unchanged.
- **Checks:** typecheck, lint and secret scan pass. Unit and DB tests: 1516/1516. UI tests: **91/92** on a quiet machine; the one failure is the known macOS-only keyboard test.
- **For Thalia** (DECISIONS_NEEDED.md): there's no in-app account deletion. The page says to ask the operator. Options: (a) build a Settings delete flow, (b) add a contact address, (c) leave it.

| # | Item | Before | After | Why |
| --- | --- | --- | --- | --- |
| 5 | Accessibility | 7 | **8** | mic note is announced with Ask; refusal message gives a fix; axe clean on every page incl. /privacy |
| 7 | Security & cost | 8 | **8** | privacy claims now test-guarded (analytics), no change to data flows |
| 8 | Web launch readiness | 6 | **7** | privacy page and mic explainer; account deletion waits on Thalia |

Next: iteration 5, play before the whole briefing is rendered (backlog item 5, the biggest Feel gap), then the fresh-eyes review.

## Iteration 5: text follows the reader's text size (2026-12-21, branch `polish/text-size`, stacked on `polish/privacy`)

**Planned pick, not built: play before the whole render** (backlog item 5, the biggest Feel gap). It would reverse run 24's recorded decision: one file through one `<audio>` element, so iOS keeps playing when locked and never switches source (PROGRESS.md; GOAL.md Phase 2 "plays as one queue"). I wrote it up in DECISIONS_NEEDED.md with four options. My recommendation is an honest time-left estimate now, then play-in-parts behind a setting after a locked-iPhone test.

**Picked instead:** backlog item 7. Every type size was in px, so a reader's larger default text size changed nothing. That's the web equivalent of ignoring Dynamic Type.

- **Test first:** `e2e/text-size.e2e.ts`, 9 screens at 375 px with the root at 200%. Reading text must double, headings must grow, nothing may scroll sideways, and no text may be cut off. **9/9 failed** before: body text stayed 16 px.
- **Changed:**
  - `app/theme.css`: all 17 font sizes converted from px to rem (same size at the default 16 px).
  - On iPhone, `html { font: -apple-system-body }`, so rem follows the Text Size setting. iOS's default is 17 px, so type there is about 6% larger than before. That needs checking on a real device.
  - Headings, the wordmark and labels may break inside a word. They hyphenate where the browser can; Chromium here breaks without a hyphen ("Newslet / ters"), and Safari hyphenates English.
  - `/mail` text and its connection list now use the theme (`px-body`, `px-note`, `px-list`), and Disconnect is a themed button. Its paragraphs were the last unstyled text.
  - `lib/ui/theme.test.ts`: the large-text contrast rule now reads rem as px at the default root, with a control. Any other unit fails rather than passing unread.
- **Metric:**

  | Check | Before | After |
  | --- | --- | --- |
  | Screens whose reading text follows a 200% text size | 0/9 | 9/9 |
  | Screens with sideways scroll at 200% (375 px wide), after the rem change | 5 (`/`, `/login`, `/newsletters`, `/settings/listening`, `/mail`) | 0 |

  At 100%, sizes are identical; every earlier look and axe test passes.
- **Checks:** typecheck, lint and secret scan pass. Unit and DB tests: 1517/1517. UI tests: **100/101**; the one failure is the known macOS-only keyboard test.

| # | Item | Before | After | Why |
| --- | --- | --- | --- | --- |
| 1 | Feel | 7 | 7 | first-render wait unchanged, now a decision for Thalia |
| 4 | Design | 7 | **7** | /mail now themed; long headings break inside words at 200% |
| 5 | Accessibility | 8 | **9** | text resizes to 200% on all 9 screens with no loss (1.4.4, 1.4.10); axe 0; 44 px targets |

## Fresh-eyes review after iteration 5 (2026-12-21)

I read the app as a stranger would, from the sign-in screen to a spoken answer, and re-read iterations 1–5. Here are the ten harshest critiques, each with its evidence and where it goes.

1. **The first listen of the day is still a long wait.** An uncached 10-minute briefing renders for about 16 minutes on iPhone before Play appears. Nothing polished so far changes that, and it's the first impression that matters most. → DECISIONS_NEEDED (play early); meanwhile **backlog: an honest time-left estimate on the loading screen** (option c, in scope).
2. **A stranger cannot get in.** `/login` has no sign-up, and accounts are created by hand in Supabase. GOAL.md and the README never mention sign-up, so for a public launch this is a product decision, not polish. → **DECISIONS_NEEDED (new): sign-up or invite-only.**
3. **No account deletion.** It's already logged in DECISIONS_NEEDED; app stores and privacy law expect it before launch.
4. **None of the launch work is proven on an iPhone.** That includes Add to Home Screen, the standalone status bar, the 17 px iOS text base, Safari hyphenation, the offline screen inside an installed app, and the mic note's first prompt. Every UI test runs in desktop Chromium. → LAUNCH_READINESS checklist for Thalia.
5. **Six stacked PRs (#89–#94).** Each must merge in order with a base change, and a conflict low in the stack ripples up. → From iteration 6, base new branches on `main` when they don't touch earlier files, and say so in each PR.
6. **Home still isn't the mockup.** There's no "Today" briefing card, no "In today's mix", and a flat nav of five buttons where the mockup has a tab bar. Design is capped at 7 until it's closer. → **backlog: Home's briefing card** (the mockup's Main artboard; existing data only, no new feature).
7. **Headline words break mid-word at large text sizes** in Chromium ("Newslet / ters") with no hyphen. It's legible and allowed, but ugly on Android. → **backlog (low):** headings could scale a little less than body text at very large sizes, as iOS large titles do.
8. **The voice loop is unmeasured on the real model.** Scored 4 at audit and still unverified: the < 2 s / < 5 s answer target needs `answer-latency.yml`, which costs money. → Listed for Thalia; stays blocked by "stand-ins only".
9. **Test helpers are copied, not shared.** The same seed-a-briefing code appears in 10 UI test files; the three this loop added made it worse. A fake-API change means 10 edits. → **backlog: one `e2e/seed.ts`** (test-only refactor, no behaviour change).
10. **Privacy claims can drift.** Only the analytics claim is test-guarded; "the recording never leaves your device" and "does not keep your questions" rely on comments. → **backlog: guard the voice claim.** For example, a unit test that `/api/answer` takes text only and that player-view never sends recorded samples.

### Backlog after the review (ranked)

| # | Item | Bar item |
| --- | --- | --- |
| 1 | Time-left estimate on the loading screen | Feel |
| 2 | Home briefing card toward the mockup | Design |
| 3 | Guard the privacy voice and question claims with tests | Security |
| 4 | Shared `e2e/seed.ts` | Reliability |
| 5 | Waveform width on desktop | Design |
| 6 | FK index migration (file only; applying it is Thalia's call) | Reliability |
| 7 | Headings scale less at very large text | Design |

**Blocked on Thalia:**
- dark mode (approval);
- play early (DECISIONS_NEEDED);
- sign-up;
- account deletion;
- real-model latency and eval runs;
- every iPhone check.

**Scores now:**

| Item | Score |
| --- | --- |
| Feel | 7 |
| Voice | 4 |
| Reliability | 7 |
| Design | 7 |
| Accessibility | 9 |
| Summaries | 8 |
| Security & cost | 8 |
| Launch readiness | 7 |

Accessibility is the only item at ≥9. Voice and Summaries can't move without paid runs, which Thalia has held back ("stand-ins only"), and Feel can't reach 9 without a decision on play early.

## Iteration 6: time left while the briefing renders (2026-12-21, branch `polish/time-left`, stacked on `polish/text-size`)

Picked: the review's top backlog item. The first listen of the day still renders everything before Play (up to about 16 minutes on iPhone; starting early is Thalia's decision). Until she decides, the wait should at least be honest. The loading screen said only "12 of 80 sentences ready", which doesn't tell a listener whether to wait or come back.

- **Test first:**
  - `lib/ui/time-left.test.ts` (8 tests) and a wording test in `loading.test.ts`. Both failed: the module was missing and the copy had no time left.
  - `render-ahead.test.ts`: progress must say which sentence finished and whether it was cached. Failed.
  - UI test in `listen.e2e.ts` (slowed stand-in renderer). Failed without the Listen wiring.
- **Changed:**
  - `lib/ui/time-left.ts`: characters per second of real rendering.
    - Cached sentences count as done, never as speed.
    - The first render, which carries the model's warm-up, isn't timed.
    - No estimate until three sentences have rendered over at least 2 s.
    - Shown in whole minutes ("About 14 minutes left.", "Less than a minute left.").
  - `prepareClips`'s `onProgress` now reports the finished sentence's index and whether it was rendered.
  - Listen feeds the estimate to the loading screen.
- **Caught by the UI test:** the first version gave an estimate after renders that finished in a bunch, milliseconds apart (the look-ahead keeps three in flight). That would have promised "less than a minute" from no real timing. Fixed with the 2-second floor, and a unit test now pins it.
- **Metric:**

  | Check | Before | After |
  | --- | --- | --- |
  | Loading screen during a first render gives an honest time left | no | yes, after the first ~3 timed sentences |

  It's checked with the stand-in renderer only. On iPhone, the estimate's accuracy depends on how steady Kokoro's speed is, which isn't measured here.
- **Checks:** typecheck, lint and secret scan pass. Unit and DB tests: 1527/1527 (10 new). UI tests: **101/102**; the one failure is the known macOS-only keyboard test.

| # | Item | Before | After | Why |
| --- | --- | --- | --- | --- |
| 1 | Feel | 7 | **7** | the wait is honest now, but it's still the wait; 9 needs the play-early decision |
| 3 | Reliability | 7 | **7** | an estimate never shows from too little timing (unit-pinned) |

Next: iteration 7, the privacy claims guarded by tests (review item 10), based on `main` where possible.

## Iteration 7: the voice and question privacy promises, under test (2026-12-21, PR #96, based on `main`)

Picked: review item 10. `/privacy` promises "the recording never leaves your device" and "Impartly does not keep your questions or the answers", but only the analytics claim was test-guarded. As the review proposed, this PR is based on `main`: it touches no file the stack changes, so it can merge in any order. This log entry lives here because `QUALITY_LOG.md` isn't on `main` yet.

- **Tests:**
  - `lib/routes/answer-privacy.test.ts`: the answer route hands the question only to the answerer, never to the newsletter read, the daily count or a log line, and the answer never reaches them either. The real answer steps only read; their one write is `answer_take(p_user_id, p_cap)`.
  - `e2e/voice-privacy.e2e.ts`: a real Ask with a scripted voice, recording every request, beacon and socket. Nothing audio-like leaves (type, WAV header, or a body over 4 KB), no socket opens, and the one `/api/answer` request is JSON with exactly `question` and `newsletterId`.
  - `e2e/seed.ts`: the shared seeding helper (review item 9, started).
- **Proved to bite:** these guard behaviour that was already correct, so each needed a check that it can fail. Adding `console.info(question)` to the route fails the unit test. A control test shows the UI check catches a WAV upload.
- **Found:** nothing. The app keeps both promises.
- **Metric:**

  | Check | Before | After |
  | --- | --- | --- |
  | Privacy-page claims guarded by a test | 1 of 7 sections (analytics) | 3 (analytics, voice, questions) |

- **Checks on #96's branch:** unit and DB tests 1512/1512; UI tests 67/68 (the known macOS-only keyboard test).

| # | Item | Before | After | Why |
| --- | --- | --- | --- | --- |
| 7 | Security & cost | 8 | **8** | the privacy promises that matter most are now enforced. Still open: leaked-password protection is off (Thalia), and the Gmail OAuth routes have no rate limit (low risk) |

## Iteration 8: Home's briefing card, toward the Main mockup (2026-12-21, stacked on #95)

Picked: review backlog item 2. The Main mockup (GOAL.md 1a, "Today" artboard) leads with a briefing card: length, newsletters, voice, speed, one Play, then "In today's mix". Home had only the three how-it-works steps, so on a normal morning the listener read onboarding text every day. Kept to existing data: the mockup's greeting by name, the date and the TODAY / LIBRARY / SETTINGS tab bar are not built (no name is stored; the tab bar would be a new navigation model, a product call).

- **Tests first (failed before):**
  - `lib/briefing/today.test.ts`: per-newsletter and total minutes from the script's words, speed scales it, an empty briefing is 0 and lists nothing.
  - `e2e/home.e2e.ts` "with a briefing ready…": the card is a region named "Today's briefing", says the newsletter count, voice and speed, has one watermelon link to `/listen`; "In today's mix" lists both newsletters with minutes; the onboarding steps are gone; axe clean.
- **Did:**
  - `lib/briefing/today.ts`: `briefingAtAGlance(script, speed)`, 165 words a minute (the rate `tests/speech/kokoro.models.ts` holds Kokoro to, within 25%). An estimate, so screen readers hear "About N min".
  - `app/page.tsx`: reads the briefing with the Listen page's own loader (`loadListenData`, same RLS-scoped reads); on any failure Home falls back to the steps.
  - `app/theme.css`: `.px-today` card classes, tokens only. The play icon moved to `app/ui/icons.tsx`, shared with the player.
  - The Play link keeps the name "Listen to your briefing", so the older Home and Listen tests and anyone's habit still find it.
- **Metric:**

  | Check | Before | After |
  | --- | --- | --- |
  | Mockup "Today" elements on Home (card, length, count, voice/speed, Play, mix list) | 0 of 6 | 6 of 6 |
  | Taps from opening the app to the player, briefing ready | 1 (after reading the steps) | 1 (the Play on the card) |

  Screenshot at 390 px: card and mix list fit with no sideways scroll; the 200% text test still passes.
- **Checks:** typecheck, lint pass. Unit and DB 1531/1531 (4 new). UI 102/103 (the known macOS-only keyboard test).

| # | Item | Before | After | Why |
| --- | --- | --- | --- | --- |
| 1 | Feel | 7 | **7** | Home now answers "what's today?" at a glance; the render wait still caps it |
| 4 | Design | 7 | **8** | Home now matches the mockup's main screen, short of the tab bar and greeting (product calls) |

Next: iteration 9, the waveform width on desktop (review item 5).

## Iteration 9: the waveform spans the player on desktop (2026-12-21, stacked on #97)

Picked: review backlog item 5 (audit finding: "The waveform fills only half the width on desktop"). The 40 bars are capped at 6 px each, so at the 600 px page width they stopped short and left an empty strip beside the progress.

- **Test first (failed before):** `e2e/listen.e2e.ts` "the waveform spans the player's width", at 1280×800 and 375×812. The first bar's left edge to the last bar's right edge must cover at least 97% of the row; every bar must be at most 6 px wide; the page must not scroll sideways.
- **Did:** `.px-wave` gets `justify-content: space-between` in `app/theme.css`. The bars keep their thin pixel look and spread across the row. Which bars count as played is still worked out from the bar's index, and the bars are evenly spaced, so the played edge still matches the time.
- **Metric:**

  | Check | Before | After |
  | --- | --- | --- |
  | Waveform span on desktop (1280 px) | 59.5% of the row | 100% |
  | Waveform span on a phone (375 px) | ≥97% | unchanged |
  | Widest bar | 6 px | 6 px |

- **Checks:** typecheck, lint pass. Unit and DB 1531/1531. UI 104/105 (2 new; the one failure is the known macOS-only keyboard test).

| # | Item | Before | After | Why |
| --- | --- | --- | --- | --- |
| 4 | Design | 8 | **8** | the last layout gap from the audit is closed; 9 waits on dark mode (proposal awaiting Thalia) and the tab-bar call |

Next: iteration 10, the FK index migration file (review item 6; applying it is Thalia's call), then the fresh-eyes review.

## Iteration 10: indexes for the six composite foreign keys (2026-12-21, PR #99, based on `main`)

Picked: review backlog item 6 (audit: the Supabase performance advisor's six unindexed composite foreign keys). Based on `main`: it touches no stacked file, so it can merge in any order. The log lives here because `QUALITY_LOG.md` isn't on `main` yet.

- **Test first (failed before):** `tests/db/fk-indexes.test.ts`, on real Postgres with every migration applied. It lists each foreign key in `public` and `private` that no index covers (an index whose leading columns are exactly the key's). Before, it found six: `newsletters` (connection_id, user_id) and (feed_id, user_id); `report_feeds` (feed_id, user_id) and (report_id, user_id); `summaries` (newsletter_id, user_id); `summary_usage` (newsletter_id, user_id). These are the same six the advisor reported. A control adds an unindexed key inside a rolled-back transaction and the check catches it.
- **Did:** `supabase/migrations/20261221120000_fk_indexes.sql`, six `create index if not exists`. Additive only. Not applied to production: that is Thalia's call (DECISIONS_NEEDED.md).
- **Metric:**

  | Check | Before | After |
  | --- | --- | --- |
  | Foreign keys without a covering index | 6 | 0 |

- **Checks:** typecheck, lint, secret scan pass. Unit and DB tests 1533/1533 (2 new); DB 335/335 on #99's own branch. UI tests not re-run: no app code changed, and they run against a stand-in Supabase that doesn't load migrations.

| # | Item | Before | After | Why |
| --- | --- | --- | --- | --- |
| 3 | Reliability | 7 | **7** | deletes stay fast as tables grow, once applied; the render wait and real-device checks still cap it |
| 7 | Security & cost | 8 | **8** | unchanged; the advisor's performance lints are down to the one unused index |

## Fresh-eyes review 2 (after iteration 10, 2026-12-21)

Every screen screenshotted at 390×844 on the stack top (#98 plus the iteration 10 log), as a new user and with a briefing ready. Read cold, as someone opening Impartly for the first time. The ten harshest critiques, worst first:

1. **The first listen of the day still waits for the whole briefing to render** (Feel). The time-left estimate (iteration 6) makes the wait honest, not shorter. Blocked on the play-early decision (DECISIONS_NEEDED.md).
2. **Home's heading breaks "newslet-ters" mid-word at normal text size on a phone** (Design; my regression from iteration 5). `hyphens: auto` was added so long words wrap at 200% text, but browsers also hyphenate a word that would have fit whole on the next line. `overflow-wrap: anywhere` alone already prevents the sideways scroll.
3. **Every screen has a different navigation row** (Feel, Design). Newsletters: Reports, Delivery time, Sign out. Delivery time: Newsletters, Reports, Sign out. Listening: Delivery time, Listen. Reports: Listen, Newsletters, Settings. Mail: Sign out only. Home is reached only by the wordmark, which doesn't look like a link. The mockup's tab bar is a product call, but one consistent set of links isn't.
4. **"Sign out" sits in the top navigation as a peer of the pages** (Newsletters, Delivery time, Mail). On a fresh account the first three buttons under the wordmark are things a new user doesn't need, and the one they might tap by mistake signs them out.
5. **Delivery time contradicts itself before you save** (Feel). The green card says "Your next briefing: Tue 7:00 AM" and "Until you save, briefings are ready at 7:00 AM UTC", while the time-zone menu already shows America/Los Angeles. Which 7:00 is it?
6. **Mail explains nothing** (Ship-readiness). "No mailbox is connected." and a button. It doesn't say why you'd connect Gmail, what read-only means, or that public feeds work without it. Sign out is the second button.
7. **Domain names are set in uppercase Silkscreen and wrap mid-domain** ("NEWSLETTER.STRICTLYVC / .COM", "· NOT CHECKED / YET") on Newsletters. A domain is read, not glanced at; iteration 2's rule puts read text in DM Sans.
8. **Home's briefing card doesn't say when the briefing was ready** (Feel). The mockup's "READY 7:00" tells you it's today's; Home says "Your briefing is ready." even if it's yesterday's. The delivery time is already loaded.
9. **Reports shows nothing to act on if an account has no report** (Reliability). In production a trigger gives every account a default report, so only stand-in data shows it, but if that ever fails the page is a heading and one line with no action.
10. **Voice and real-device numbers are still all stand-ins** (Voice, 4). Tap-to-audio, Ask-to-Bell and answer latency on an iPhone with real models are unmeasured and can only be measured by Thalia (the spend and device decisions).

What holds up: every screen is on the palette and fonts, one watermelon action per screen, readable at 200% text, axe-clean, installable, honest about privacy, and the newsletters → Continue → Listen journey is one tap.

**Re-ranked backlog** (fixable now, without a product decision):

| # | Item | Bar item | Critique |
| --- | --- | --- | --- |
| 1 | Hyphenate headings only when a word can't fit (normal size: no breaks; 200%: no sideways scroll) | Design | 2 |
| 2 | Delivery time: one clear zone before saving | Feel | 5 |
| 3 | One navigation set on every inner screen, Sign out moved to the page foot | Feel, Design | 3, 4 |
| 4 | Domains and feed status in DM Sans on Newsletters | Design | 7 |
| 5 | Mail: say what connecting does and doesn't do | Ship-readiness | 6 |
| 6 | Home card: when the briefing was ready | Feel | 8 |
| 7 | Reports: an empty state with a way forward | Reliability | 9 |
| 8 | Headings scale less at very large text (carried over) | Accessibility | — |

Blocked on Thalia: play early (1), the tab bar (3, beyond a consistent link set), dark mode, sign-up, account deletion, the FK migration in production, and every real-model and real-iPhone measurement (10).

| # | Item | Score | Why it stays |
| --- | --- | --- | --- |
| 1 | Feel | 7 | the render wait; inconsistent navigation |
| 2 | Voice | 4 | unmeasured on real models and devices |
| 3 | Reliability | 7 | real-device behaviour unverified |
| 4 | Design | 8 | a regression (hyphenation) and inconsistent nav; dark mode pending |
| 5 | Accessibility | 9 | holds |
| 6 | Summaries | 8 | the real eval needs a paid model run |
| 7 | Security & cost | 8 | leaked-password protection is off (Thalia) |
| 8 | Ship-readiness | 7 | sign-up and account deletion decisions; Mail copy |

Next: iteration 11, backlog item 1 (heading hyphenation).

## Iteration 11: headings stop breaking words that fit (2026-12-21, stacked on #98)

Picked: review 2's backlog item 1, a regression I introduced in iteration 5. `hyphens: auto` was there so a long heading word wraps at 200% text, but browsers hyphenate any long word near a line end, even one that fits whole on the next line. On a phone Home read "Your newslet- / ters, read to / you."

- **Test first (failed before):** `e2e/text-size.e2e.ts` "at normal text: no heading or label breaks a word", for all nine screens plus Home before any newsletter is picked, at 375 px. For each word in every `h1`, `h2`, wordmark and label, it measures the word's rendered line boxes; a word on two lines is a split. Before: "newsletters," (Home) and "connect" (Privacy).
- **Did:** removed `hyphens: auto` from the rule in `app/theme.css`, keeping `overflow-wrap: anywhere`. That breaks a word only when it can't fit on a line of its own, which only happens at very large text.
- **Metric:**

  | Check | Before | After |
  | --- | --- | --- |
  | Words split across lines in headings and labels, normal text, 375 px, 10 screens | 2 | 0 |
  | Screens that scroll sideways at 200% text | 0 | 0 |

- **Checks:** typecheck, lint pass. Unit and DB 1531/1531. UI 114/115 (10 new; the one failure is the known macOS-only keyboard test).

| # | Item | Before | After | Why |
| --- | --- | --- | --- | --- |
| 4 | Design | 8 | **8** | the regression is gone and now guarded; dark mode and the navigation set remain |

Next: iteration 12, Delivery time's two 7:00s before saving (review 2, backlog item 2).

## Iterations 12–17: the rest of review 2's backlog, in one batch (2026-12-21, stacked on #100)

Thalia: "can we speed up this iteration process and just run everything". From here: one branch and one PR, still a failing test first and one commit per fix, targeted tests after each, the full suite once at the end.

| # | Fix (commit) | Test first (failed before) | Before → after |
| --- | --- | --- | --- |
| 12 | Delivery time names one zone per time before the first save: "Tue 7:00 AM UTC" and "7:00 AM UTC (11:00 PM in Los Angeles). Pick your time below, then Save." | `e2e/settings.e2e.ts` first-visit test | times with no zone or the wrong one: 2 → 0 |
| 13 | One shared set of page links at the foot of Newsletters, Delivery time, Listening, Reports and Mail (`app/ui/site-nav.tsx`): Home, Listen, Newsletters, Reports, Delivery time, the current one filled; Sign out after them. Headers keep only the wordmark. | `e2e/nav.e2e.ts` (5) | different link sets across the 5 screens: 5 → 1; Sign out above the page heading: 3 screens → 0; Mail had no page links |
| 14 | Newsletters: domains and check status in DM Sans as written, not uppercase Silkscreen; notes break a word only when it can't fit | `e2e/newsletters.e2e.ts` | domain font: Silkscreen uppercase → DM Sans |
| 15 | Mail says what connecting Gmail does before the button: optional, picks up newsletters in the inbox, read-only, never sends/deletes/changes, disconnect any time, link to `/privacy#mail` | `e2e/privacy.e2e.ts` | explanation: none → five claims, same as /privacy |
| 16 | Home's briefing card says when it was ready: "Ready 7:00 AM" today, "Ready Sun 7:00 AM" for an earlier day, in the listener's zone (`readyLabel`, `lib/briefing/today.ts`) | `lib/briefing/today.test.ts` (4) and `e2e/home.e2e.ts` | ready time on Home: absent → shown |
| 17 | Reports with no report yet (a new account gets one only when its first newsletter is picked: `private.ensure_report`) says so and offers one watermelon "Pick newsletters" | `e2e/reports.e2e.ts` | actions on an empty Reports: 0 → 1 |
| 18 | The page heading grows less than body text at very large text: `min(2.5rem, 1.25rem + 6vw)`, unchanged (40 px) at the normal size | `e2e/text-size.e2e.ts` | at 200% on a 375 px phone: 2× → 1.56×; Home's heading 420 → 263 px tall |

Finding on the way: item 17 is not only stand-in data, as review 2 guessed. In production too, a new account has no report until its first newsletter, so the empty Reports page was a real dead end for new users.

- **Checks (end of batch):** typecheck, lint, secret scan pass. Unit and DB 1535/1535. UI 123/124 (14 new; the one failure is the known macOS-only keyboard test, green on Linux CI).

| # | Item | Before | After | Why |
| --- | --- | --- | --- | --- |
| 1 | Feel | 7 | **8** | consistent navigation, no contradictory times, Home says what's ready and when; 9 needs play-early (Thalia) |
| 4 | Design | 8 | **8** | review 2's design items closed; 9 needs dark mode and the tab-bar call (Thalia) |
| 5 | Accessibility | 9 | **9** | large text now keeps headings in proportion |
| 8 | Ship-readiness | 7 | **7** | no dead ends for new users; sign-up and account deletion are Thalia's calls |

The backlog that can be done without Thalia is now empty. Next: LAUNCH_READINESS.md.

## Daily spending caps (2026-12-25, branch `security/daily-spend-caps`, asked for by Thalia)

**The gap.** Spoken answers were capped per person per day, and summaries only per run (30). Nothing was capped across the whole app, so many accounts together had no limit. One account could also trigger summaries all day by swapping newsletters.

| Paid call | Per person per day | Whole app per day |
| --- | --- | --- |
| Spoken answers | 10 (unchanged) | none → **50** |
| Summaries | none → **50** | none → **300** |

- **What the caps cost at most:** about $0.60 a day, from the earlier estimates of $0.011 an answer and $0.0001 a summary. These are estimates, not a guarantee: provider spend limits are still the hard stop.
- **Normal use:** the busiest day so far had 21 summaries (production `summary_usage`), so 50 leaves room.
- **Fails closed:** if the count can't be read, the model isn't called. A mistyped setting means the default, never "no limit".
- **Tests first:** `tests/db/spend-caps.test.ts` (16 tests, including eight simultaneous connections against a cap of 5) and `lib/spend-caps.test.ts`.
- **Limit of the design:** one counted summary can make a second request when the first is cut off, so requests can reach twice the count.
- **Running the UI tests:** keep one worker. They share one fake database, and the audio tests play in real time, so parallel runs fail for reasons unrelated to the code.
