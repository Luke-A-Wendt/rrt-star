// Certify that start and finish share a sufficiently complex free path.

import { clearCellAt, clearSegment } from './guideCells.js';
import { LIMITS, WALL_THICKNESS } from './settings.js';
import { distances } from './driveGuide.js';
import { steering } from './steering.js';
import { plateCorners } from './wallShape.js';

const MIN_DETOUR = 1.7; // grid distance relative to straight-line distance
const BASE_TURNS = 4; // one additional turn for every doubling in size

// Compare lengths in cell units. Wider roads can occupy a larger world
// while keeping the same detour and bend requirements as a compact maze.
function enoughDetour(grid, a, b, hops) {
  const direct = Math.hypot((a.x - b.x) / grid.dx, (a.y - b.y) / grid.dy);
  return hops >= Math.max(7, grid.cols / 2, MIN_DETOUR * direct);
}

// When many destinations share the same neighbors, run the grid search
// once per fixed endpoint. Leave the full visibility check to finalists.
export function detourFilter(board, grid, world, endpoints) {
  const cell = p => clearCellAt(grid, p.x, p.y, world, grid.samples ?? board.samples);
  const fields = [];
  for (const endpoint of endpoints) {
    const id = cell(endpoint);
    if (id < 0) return () => false;
    fields.push({endpoint, hops: distances(grid.links, id)});
  }
  return candidate => {
    const id = cell(candidate);
    return id >= 0 && fields.every(({endpoint, hops}) => enoughDetour(grid, endpoint, candidate, hops[id]));
  };
}

// Restrict candidates to a connected Dijkstra corridor so a large maze
// doesn't need an all-pairs graph over tens of thousands of corners.
// Include the centres at its bends and the exposed corners of adjoining
// obstacles. The grid only proposes vertices. Every edge must be visible.
function vertices(board, grid, world, poses, directGuide = false) {
  const { links, segments, mask, wallRuns, samples = board.samples } = grid;
  const [start, goal] = poses.map(p => clearCellAt(grid, p.x, p.y, world, samples));
  if (start < 0 || goal < 0) return null;
  const dist = distances(links, goal);
  // Prefer endpoints separated by a real detour through the maze.
  if (dist[start] < 0 || !directGuide && !enoughDetour(grid, poses[0], poses[1], dist[start])) return null;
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
  const guideEnd = points.length;
  if (directGuide) return {points, guideEnd};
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
      const key = Math.round(X * 100) + ',' + Math.round(Y * 100);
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
  return { points, guideEnd };
}

// The guide vertices precede the wall corners. Once BFS has ruled out
// shortcuts, a visible polyline along these bends is a sufficient witness.
// Check the actual segments, including both off-centre endpoint approaches.
function checkedGuide(points, guideEnd, world) {
  const path = [points[0], ...points.slice(2, guideEnd), points[1]];
  for (let i = 1; i < path.length; i++) {
    if (!clearSegment(world, ...path[i - 1], ...path[i])) return null;
  }
  return path;
}

// Traverse the visibility graph lazily in order of fewest straight legs.
// Reject pairs with a shortcut through the sampled corners.
export function visibilityPath(board, grid, world, poses, { witnessOnly = false, directGuide = false } = {}) {
  const graph = vertices(board, grid, world, poses, directGuide);
  if (!graph) return null;
  const { points, guideEnd } = graph;
  if (directGuide) return checkedGuide(points, guideEnd, world);
  const minTurns = BASE_TURNS + Math.max(0, Math.floor(Math.log2(grid.cols / 6)));
  const from = new Int32Array(points.length).fill(-1);
  const queue = [0];
  from[0] = 0;
  let depth = 0, layerEnd = 1;
  for (let q = 0; q < queue.length; q++) {
    if (q === layerEnd) {
      layerEnd = queue.length;
      depth++;
      // Every possible path with fewer than minTurns bends has already
      // been tested. Keep searching if a custom wall spoils the guide.
      if (witnessOnly && depth === minTurns) {
        const path = checkedGuide(points, guideEnd, world);
        if (path) return path;
      }
    }
    const i = queue[q];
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
        return path.length - 2 >= minTurns ? path.reverse() : null;
      }
      queue.push(j);
    }
  }
  return null;
}
