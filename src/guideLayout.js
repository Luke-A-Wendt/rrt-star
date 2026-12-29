import { WALL_GRID } from './settings.js';

// The wall nodes, editor and routing graph use the same physical grid.
// Leave any partial strip at the far edge inside the existing frame.
export function laneCentres({ cols, rows }) {
  const lines = n => Array.from({ length: n + 1 }, (_, i) => i * WALL_GRID);
  const centres = n => Array.from({ length: n }, (_, i) => (i + .5) * WALL_GRID);
  const xs = centres(cols), ys = centres(rows);
  const samples = [];
  for (const y of ys) for (const x of xs) samples.push([x, y]);
  return { xs, ys, samples, xLines: lines(cols), yLines: lines(rows) };
}
