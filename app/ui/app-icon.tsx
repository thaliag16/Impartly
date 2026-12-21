// The home-screen icon (polish iteration 3): a pixel sound wave, sand bars on mocha green
// with the middle bar in watermelon, drawn on a 20-unit grid with square corners (GOAL.md
// 1a): bars 2 units wide with 1-unit gaps. They sit inside the middle 14 units, so a
// launcher's round or squircle mask never clips them. Rendered to PNG by next/og at build time; colours come from the theme.
import { token } from "../../lib/ui/tokens";

const GRID = 20;
// [column, height] in grid units; each bar is 2 units wide, centred vertically.
const BARS: [number, number][] = [
  [3, 6],
  [6, 10],
  [9, 14],
  [12, 8],
  [15, 4],
];

export function AppIcon({ px }: { px: number }) {
  const unit = px / GRID;
  return (
    <div style={{ width: px, height: px, display: "flex", position: "relative", background: token("mocha-green") }}>
      {BARS.map(([col, h], i) => (
        <div
          key={i}
          style={{
            position: "absolute",
            left: col * unit,
            top: ((GRID - h) / 2) * unit,
            width: 2 * unit,
            height: h * unit,
            background: i === 2 ? token("watermelon") : token("sand"),
          }}
        />
      ))}
    </div>
  );
}
