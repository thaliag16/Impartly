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
