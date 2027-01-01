import { WALL_GRID } from './settings.js';

// The wall nodes, editor and routing graph use the same physical grid.
function axis(count, step, span, limit) {
  const offset = span ? (span - count * step) / 2 : 0;
  if (count > limit) {
    // Use pairs of neighboring snap lines across the full span. The
    // intervening open strips need only one routing cell each, even on
    // kilometre-wide maps. No interior line moves off the pitch lattice.
    const lines = Array.from({length:limit + 1}, (_, i) => {
      const pair = i - i % 2;
      const index = Math.round(pair * count / limit) + i % 2;
      return offset + index * step;
    });
    const centres = lines.slice(1).map((end, i) => (lines[i] + end) / 2);
    lines[0] = 0;
    lines[limit] = span;
    return {lines, centres};
  }
  const lines = Array.from({length:count + 1}, (_, i) => offset + i * step);
  const centres = Array.from({length:count}, (_, i) => offset + (i + .5) * step);
  if (span) {
    lines[0] = 0;
    lines[count] = span;
  }
  return {lines, centres};
}

export function laneCentres({ cols, rows, dx = WALL_GRID, dy = WALL_GRID, frame, maxCols, maxRows }) {
  const {lines:xLines, centres:xs} = axis(cols, dx, frame?.width, maxCols);
  const {lines:yLines, centres:ys} = axis(rows, dy, frame?.height, maxRows);
  const samples = [];
  for (const y of ys) for (const x of xs) samples.push([x, y]);
  return {xs, ys, samples, xLines, yLines};
}
