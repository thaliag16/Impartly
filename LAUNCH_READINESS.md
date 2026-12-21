# Launch readiness (polish mission, 2026-12-21)

**Verdict: not yet at the bar.** Six of the eight items are at 7–9, and everything an agent can fix without you is done. What's left needs your decisions, a real iPhone or a paid model run. Detail and evidence: QUALITY_LOG.md. Your decisions: DECISIONS_NEEDED.md.

## Scores (bar: 9 or more, with evidence)

| Item | Score | What holds it back |
| --- | --- | --- |
| Feel | 8 | The first listen of the day waits for the whole briefing to render (about 16 min for a 10-min briefing on an iPhone, uncached) |
| Voice loop | 4 | Tap-to-audio, Ask-to-Bell and answer latency are unmeasured on real models and a real iPhone |
| Reliability | 7 | Real-device behaviour (lock screen, calls, AirPods) is unverified |
| Design | 8 | Dark mode (proposal waiting) and the mockup's tab bar |
| Accessibility | 9 | — (axe-clean, 200% text, keyboard, reduced motion, 44 px targets) |
| Summaries | 8 | The real summary eval needs a paid model run |
| Security & cost | 8 | Leaked-password protection is off in Supabase |
| Ship-readiness | 7 | How people sign up, and deleting an account |

## What's done (13 PRs, all with tests written first; CI green on #89–#100)

Merge the stack in order, rebasing each onto `main`: **#89 → #90 → #91 → #92 → #93 → #94 → #95 → #97 → #98 → #100 → #101**. **#96** and **#99** are based on `main` and can go in any time.

- **Screens flow:** Newsletters → Continue → Listen in one tap (50 ms, was up to 60 s). Every screen has one next step; inner screens share one set of page links.
- **Look:** sign-in, Mail and Home follow the theme; Home shows today's briefing (length, newsletters, voice, when it was ready). The waveform spans the player; headings wrap cleanly at any text size.
- **Installable web app:** manifest, icons, offline page, service worker.
- **Privacy:** a privacy page; the analytics, voice and question promises are each guarded by tests; the mic permission copy.
- **The loading screen gives an honest time-left estimate.**
- **The database migration to index six foreign keys is written (#99), not applied.**

## What needs you

1. **Decisions** (DECISIONS_NEEDED.md):
   - playing before the whole briefing renders (lifts Feel and Voice the most);
   - the dark palette;
   - sign-up (open, invite-only or waitlist);
   - account deletion;
   - the tab bar;
   - applying the index migration;
   - turning on leaked-password protection.
2. **On your iPhone, in Safari:**
   - first-listen render time;
   - lock-screen and AirPods controls;
   - a phone call or Siri during playback;
   - Ask with the real mic;
   - adding to the Home Screen.
3. **Paid runs I didn't make (stand-ins only, as agreed):**
   - answer latency (`answer-latency.yml`), against both targets: the bar's under 2 s and GOAL.md's under 5 s;
   - the real summary eval.
4. **Merge and deploy:** I never merge my own PRs.

## Known risks

- **On-device rendering:** at 0.61× real time on the iPhone, the first listen of the day can take longer than the briefing itself.
- **Answer speed:** a 2-second answer is unlikely with web search; 5 seconds is plausible but unmeasured.
- **Stacked PRs:** the stack is 11 PRs deep, so merge in order. Conflicts are most likely in `app/theme.css` and `app/page.tsx`.
- **Test gaps:**
  - one UI test ("works from the keyboard alone") fails only on macOS and passes in CI;
  - the UI tests use a stand-in Supabase, so database triggers (such as the first report) are tested only in the real-Postgres suite.
- **Native iOS app** (App Store listing, background listening) is Phase 4 and out of scope here.
