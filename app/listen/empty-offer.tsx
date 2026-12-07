"use client";

// Shown on /listen when the briefing has nothing new (run 45). With newsletters switched
// on, it offers the picker's "Get my briefing now" (lib/feeds/brief-now.ts): fetch and
// summarize anything never pulled, then reload this page, which makes the audio. With none
// picked, it links to the picker. The server action arrives as a prop from page.tsx.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { BriefNowOutcome } from "../../lib/feeds/brief-now";

export type EmptyOffer = "brief" | "pick";

const FAILED = "Could not get your newsletters right now. Please try again; your briefing still comes at your delivery time.";

export function EmptyOfferCard({ offer, briefNow }: { offer: EmptyOffer; briefNow: () => Promise<BriefNowOutcome> }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [, startTransition] = useTransition();

  const getBriefing = () => {
    if (busy) return;
    setBusy(true);
    setNote("Getting your newsletters and summarizing them. This can take up to a minute.");
    startTransition(async () => {
      try {
        const out = await briefNow();
        if ("error" in out) {
          setNote(out.error === "signed_out" ? "Your session has ended. Please sign in again." : FAILED);
        } else if (out.summaries > 0) {
          setNote("Opening your briefing.");
          router.refresh();
        } else {
          setNote("Nothing new to fetch yet. Your next briefing comes at your delivery time.");
        }
      } catch {
        setNote(FAILED);
      } finally {
        setBusy(false);
      }
    });
  };

  if (offer === "pick") {
    return (
      <section className="px-card" data-testid="empty-offer" aria-label="No newsletters yet">
        <p className="px-body">
          <strong>No newsletters picked yet.</strong> Pick a few, then get your briefing right away.
        </p>
        <Link href="/newsletters" className="px-btn px-btn-primary">
          Pick newsletters
        </Link>
      </section>
    );
  }
  return (
    <section className="px-card" data-testid="empty-offer" aria-label="Nothing new yet">
      <p className="px-body">
        <strong>Nothing new yet.</strong> Get the newest issue of any newsletter you just picked, read to you now.
      </p>
      <button type="button" className="px-btn px-btn-primary" disabled={busy} onClick={getBriefing}>
        {busy ? "Getting your newsletters…" : "Get my briefing now"}
      </button>
      <p className="px-body px-muted" role="status">
        {note}
      </p>
    </section>
  );
}
