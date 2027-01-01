import { WALL_GRID } from './settings.js';

// The wall nodes, editor and routing graph use the same physical grid.
function axis(count, step, span) {
  const offset = span ? (span - count * step) / 2 : 0;
  const lines = Array.from({length:count + 1}, (_, i) => offset + i * step);
  const centres = Array.from({length:count}, (_, i) => offset + (i + .5) * step);
  if (span) {
    lines[0] = 0;
    lines[count] = span;
  }
  return {lines, centres};
}

export function laneCentres({ cols, rows, dx = WALL_GRID, dy = WALL_GRID, frame }) {
  const {lines:xLines, centres:xs} = axis(cols, dx, frame?.width);
  const {lines:yLines, centres:ys} = axis(rows, dy, frame?.height);
  const samples = [];
  for (const y of ys) for (const x of xs) samples.push([x, y]);
  return {xs, ys, samples, xLines, yLines};
}
