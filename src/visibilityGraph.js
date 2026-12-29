// Certify that start and finish share a sufficiently complex free path.

import { clearCellAt, clearSegment } from './guideCells.js';
import { LIMITS, WALL_GRID, WALL_THICKNESS } from './settings.js';
import { distances } from './driveGuide.js';
import { steering } from './steering.js';
import { plateCorners } from './wallShape.js';

const MIN_DETOUR = 1.7; // grid distance relative to straight-line distance
const BASE_TURNS = 4; // one additional turn for every doubling in size

// Restrict candidates to a connected Dijkstra corridor so a large maze
// doesn't need an all-pairs graph over tens of thousands of corners.
// Include the centres at its bends and the exposed corners of adjoining
// obstacles. The grid only proposes vertices. Every edge must be visible.
function vertices(board, grid, world, poses) {
  const { links, segments, mask, wallRuns, samples = board.samples } = grid;
  const [start, goal] = poses.map(p => clearCellAt(grid, p.x, p.y, world, samples));
  if (start < 0 || goal < 0) return null;
  const dist = distances(links, goal);
  // Prefer endpoints separated by a real detour through the maze.
  const direct = Math.hypot(poses[1].x - poses[0].x, poses[1].y - poses[0].y);
  if (dist[start] < Math.max(7, 3 * board.scale, MIN_DETOUR * direct / WALL_GRID)) return null;
  const points = poses.map(p => [p.x, p.y]);
  const corridor = new Uint8Array(links.length);
  let k = start;
  let prev = -1;
  while (k !== goal) {
    corridor[k] = 1;
    const next = links[k].find(j => dist[j] === dist[k] - 1);
    if (prev < 0 || next - k !== k - prev) points.push(samples[k]);
    prev = k;
    k = next;
  }
  corridor[goal] = 1;
  points.push(samples[goal]);
  const seen = new Set();
  function corners([x, y, w, h, shape]) {
    // Propose vertices just beyond the actual end caps of tilted plates.
    const pad = (world.clearance ?? LIMITS.wallClearance) + 0.02;
    const coords = shape?.line
      ? plateCorners(shape.line, WALL_THICKNESS + 2 * pad)
      : [x - pad, y - pad, x + w + pad, y - pad,
         x - pad, y + h + pad, x + w + pad, y + h + pad];
    for (let i = 0; i < coords.length; i += 2) {
      const X = coords[i], Y = coords[i + 1];
      const key = Math.round(X * 100) * 100000 + Math.round(Y * 100);
      if (seen.has(key)) continue;
      seen.add(key);
      if (steering.free(world, X, Y)) points.push([X, Y]);
    }
  }
  // A single long wall can border several guide cells. Only propose
  // corners of the physical run, even if the route touches several faces.
  function bordersRoute(index) {
    const { a, b } = segments[index];
    return corridor[a] || corridor[b];
  }
  if (wallRuns) {
    for (const { rect, faces } of wallRuns) {
      if (board.scale === 1 || faces.some(bordersRoute)) corners(rect);
    }
  } else {
    for (let i = 0; i < segments.length; i++) {
      if (mask[i] && (board.scale === 1 || bordersRoute(i))) corners(segments[i].rect);
    }
  }
  for (const rect of grid.extras ?? []) {
    corners(rect);
  }
  return points;
}

// Traverse the visibility graph lazily in order of fewest straight legs.
// Reject pairs with a shortcut through the sampled corners.
export function visibilityPath(board, grid, world, poses) {
  const points = vertices(board, grid, world, poses);
  if (!points) return null;
  const from = new Int32Array(points.length).fill(-1);
  const queue = [0];
  from[0] = 0;
  for (const i of queue) {
    const [x, y] = points[i];
    for (let j = 1; j < points.length; j++) {
      if (from[j] !== -1 || !clearSegment(world, x, y, points[j][0], points[j][1])) continue;
      from[j] = i;
      if (j === 1) {
        const path = [];
        for (let k = 1; k !== 0; k = from[k]) {
          path.push(points[k]);
        }
        path.push(points[0]);
        return path.length - 2 >= BASE_TURNS + Math.log2(board.scale) ? path.reverse() : null;
      }
      queue.push(j);
    }
  }
  return null;
}
