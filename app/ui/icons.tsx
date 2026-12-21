// Icons drawn on a pixel grid (GOAL.md 1a): whole-unit rects, crisp edges, no emoji.
// They take the text colour (fill: currentColor in app/theme.css) and are hidden from
// screen readers; every control that uses one has a text label.

const Pixels = ({ size, cells }: { size: [number, number]; cells: [number, number, number, number][] }) => (
  <svg className="px-icon" viewBox={`0 0 ${size[0]} ${size[1]}`} aria-hidden="true" focusable="false">
    {cells.map(([x, y, w, h], i) => (
      <rect key={i} x={x} y={y} width={w} height={h} />
    ))}
  </svg>
);

export const SearchIcon = () => (
  <Pixels
    size={[8, 8]}
    cells={[
      [1, 0, 3, 1],
      [0, 1, 1, 3],
      [4, 1, 1, 3],
      [1, 4, 3, 1],
      [4, 4, 1, 1],
      [5, 5, 1, 1],
      [6, 6, 2, 2],
    ]}
  />
);

export const PlusIcon = () => (
  <Pixels
    size={[7, 7]}
    cells={[
      [3, 0, 1, 7],
      [0, 3, 7, 1],
    ]}
  />
);

export const CrossIcon = () => (
  <Pixels
    size={[7, 7]}
    cells={[
      [0, 0, 1, 1],
      [1, 1, 1, 1],
      [2, 2, 1, 1],
      [3, 3, 1, 1],
      [4, 4, 1, 1],
      [5, 5, 1, 1],
      [6, 6, 1, 1],
      [6, 0, 1, 1],
      [5, 1, 1, 1],
      [4, 2, 1, 1],
      [2, 4, 1, 1],
      [1, 5, 1, 1],
      [0, 6, 1, 1],
    ]}
  />
);

export const CheckIcon = () => (
  <Pixels
    size={[8, 7]}
    cells={[
      [7, 0, 1, 1],
      [6, 1, 1, 1],
      [5, 2, 1, 1],
      [4, 3, 1, 1],
      [0, 3, 1, 1],
      [1, 4, 1, 1],
      [3, 4, 1, 1],
      [2, 5, 1, 1],
    ]}
  />
);

// An hourglass, for waiting (the loading screen's tile).
export const HourglassIcon = () => (
  <Pixels
    size={[8, 10]}
    cells={[
      [0, 0, 8, 1],
      [1, 1, 1, 2],
      [6, 1, 1, 2],
      [2, 2, 4, 1],
      [2, 3, 1, 1],
      [5, 3, 1, 1],
      [3, 4, 2, 2],
      [2, 6, 1, 1],
      [5, 6, 1, 1],
      [1, 7, 1, 2],
      [6, 7, 1, 2],
      [2, 7, 4, 2],
      [0, 9, 8, 1],
    ]}
  />
);

// The back arrow (moved here from the player in polish iteration 1, so the empty Listen
// screen can use it too).
export const BackIcon = () => <Pixels size={[8, 8]} cells={[[3, 0, 2, 2], [1, 2, 2, 2], [0, 3, 8, 2], [1, 4, 2, 2], [3, 6, 2, 2]]} />;

// Play (moved here from the player in polish iteration 8, for Home's briefing card).
export const PlayIcon = () => <Pixels size={[7, 8]} cells={[[0, 0, 2, 8], [2, 1, 2, 6], [4, 2, 2, 4], [6, 3, 1, 2]]} />;
