// The loading screen: covers a page while the voice model downloads, the briefing's audio
// is prepared, or (Phase 3) a question is being answered. Wording lives in
// lib/ui/loading.ts so it is tested without a browser.
//
//   * One live region (role="status", polite) with the label and title, so a screen
//     reader hears each stage once, not every percent.
//   * A block progress bar (role="progressbar", 0 to 100). With no percent it is
//     indeterminate: no aria-valuenow, and one square hops along the track (still under
//     prefers-reduced-motion, see app/theme.css).
//   * No watermelon: the screen has no action of its own.
import { loadingCopy, type LoadingStage } from "../../lib/ui/loading";

const BLOCKS = 10;

export function LoadingScreen({ stage }: { stage: LoadingStage }) {
  const copy = loadingCopy(stage);
  const filled = copy.percent === null ? 0 : Math.round((copy.percent / 100) * BLOCKS);
  return (
    <div className="px-loading" data-testid="loading-screen">
      <div className="px-card px-loading-card">
        <div role="status" aria-live="polite">
          <p className="px-label px-muted">{copy.label}</p>
          <h2 className="px-h2">{copy.title}</h2>
        </div>
        <div
          className={`px-blocks${copy.percent === null ? " px-blocks-busy" : ""}`}
          role="progressbar"
          aria-label={copy.title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={copy.percent ?? undefined}
        >
          {Array.from({ length: BLOCKS }, (_, i) => (
            <span key={i} className={i < filled ? "px-block px-block-on" : "px-block"} aria-hidden="true" />
          ))}
        </div>
        <p className="px-body">{copy.detail}</p>
      </div>
    </div>
  );
}
