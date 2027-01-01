import { clear, LOCAL_REACH } from './steering/clearance.js';

// A guide cell ends halfway to the next centre. Ties go to the higher
// index, as they do with floor on an evenly spaced guide.
function nearestIndex(value, centres, origin, step, count) {
  if (!centres) {
    return Math.max(0, Math.min(count - 1, Math.floor((value - origin) / step)));
  }
  let lo = 0, hi = centres.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (value < (centres[mid] + centres[mid + 1]) / 2) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

export function cellAt(grid, x, y) {
  const { xs, ys, cols, rows, origin = 0, dx, dy } = grid;
  return nearestIndex(x, xs, origin, dx, cols) + cols * nearestIndex(y, ys, origin, dy, rows);
}

// Check the entire chord, subdividing long rays just enough to use the
// collision index on large courses. Endpoints and tangencies count as hits.
export function clearSegment(world, x, y, X, Y) {
  const dx = X - x, dy = Y - y;
  const span = Math.max(Math.abs(dx), Math.abs(dy));
  const reach = world.wallIndex?.span ?? LOCAL_REACH;
  if (span <= reach || !world.wallIndex || world.walls.length < 100) {
    return clear(world, x, y, X, Y, 0);
  }
  const pieces = Math.ceil(span / (0.99 * reach));
  let a = x, b = y;
  for (let i = 1; i < pieces; i++) {
    const u = x + dx * i / pieces, v = y + dy * i / pieces;
    if (!clear(world, a, b, u, v, 0)) return false;
    a = u;
    b = v;
  }
  return clear(world, a, b, X, Y, 0);
}

// A long wall can lie to either side of a cell's nominal boundary.
// A pose behind it needs a visible approach to a neighbouring lane.
export function clearCellAt(grid, x, y, world, samples = grid.samples) {
  const nearest = cellAt(grid, x, y);
  if (!samples || !world?.walls) return nearest;
  const [u, v] = samples[nearest];
  if (clearSegment(world, x, y, u, v)) return nearest;

  const { cols, rows } = grid;
  const col = nearest % cols, row = Math.floor(nearest / cols);
  let best = -1, distance = Infinity;
  for (let j = Math.max(0, row - 1); j <= Math.min(row + 1, rows - 1); j++) {
    for (let i = Math.max(0, col - 1); i <= Math.min(col + 1, cols - 1); i++) {
      const k = i + j * cols;
      if (k === nearest) continue;
      const [X, Y] = samples[k];
      const d = (x - X) ** 2 + (y - Y) ** 2;
      if (d < distance && clearSegment(world, x, y, X, Y)) {
        best = k;
        distance = d;
      }
    }
  }
  return best;
}
