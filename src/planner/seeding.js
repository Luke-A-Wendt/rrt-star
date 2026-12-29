// Generate initial branches through the same connection and cost checks
// as random samples, including when reusing an earlier rolling solution.

import { driveGuide } from '../driveGuide.js';
import { SEARCH } from '../settings.js';
import { steering } from '../steering.js';
import { refreshLinks } from './bridges.js';
import { clamp, toTreePose, distance, toTravelEdge, intersectsCut } from './geometry.js';
import { addSample } from './growth.js';
import { considerRoute } from './routes.js';
import { pruneToCapacity, insertNode } from './topology.js';

const { sin, cos, min, abs, floor } = Math;
const { wrap, free, extend } = steering;

// Seed both rolling roots with signed, curvature-continuous extensions.
// The usual parent choice, rewiring, goal shooting and bridge tests still
// apply. Short reverse samples let a vehicle back away from a new obstacle.
function seedMotion(state) {
  const node = state.root;
  if (state.invalid) return;
  for (const sig of [1, -1]) {
    for (const turn of [0, -0.38, 0.38, -0.84, 0.84]) {
      for (const L of [1.8, 0.72, 0.24]) {
        const k = clamp(turn * min(state.a, 1.5), node.k - 0.96 * state.b * L, node.k + 0.96 * state.b * L);
        const edge = extend(state, node, sig, L, k);
        if (edge) {
          addSample(state, node, edge);
          break;
        }
      }
    }
  }
}

// Keep the public goal at the requested pose. The search joins a point
// behind it at zero curvature, so the entire last segment has that heading.
// Shorten the segment near walls and for close, user-edited endpoints.
export function straightApproach(state, length) {
  const start = toTreePose(state.poses[0]);
  const goal = toTreePose(state.poses[1]);
  const d = distance(start, goal);
  if (!free(state, goal.x, goal.y) || d < 1e-8 && abs(wrap(start.h - goal.h)) < 1e-8) return null;
  if (d > 0.001) length = min(length, d * 0.45);
  for (let L = length; L > 0.00001; L *= 0.5) {
    const entry = {
      ...goal,
      x: goal.x - L * goal.hx,
      y: goal.y - L * goal.hy,
      k: 0
    };
    const edge = extend(state, entry, 1, L, 0);
    if (edge) return {
      entry,
      edge
    };
  }
  return null;
}

// A checked guide route is also a pair of ordinary RRT* branches. A
// middle bridge lets both trees improve it and reuse pieces after a cut.
function seedBranches(state, route) {
  considerRoute(state, route);
  if (state.best?.edges !== route || route.length < 3 || abs(route.at(-1).endK) > 1e-7) return;
  const reverse = state.reverse;
  const middle = floor(route.length / 2);
  const right = route.length - middle - 1;
  const cap = min(state.target | 0, state.p.capacity + reverse.p.capacity);
  const half = floor(cap / 2);
  if (middle >= cap - half || right >= half) return;
  pruneToCapacity(state, cap - half - middle, reverse);
  pruneToCapacity(reverse, half - right, state);
  function append(tree, v, edge) {
    const h = edge.endH;
    return insertNode(tree, {
      x: edge.x,
      y: edge.y,
      h,
      k: edge.endK,
      hx: cos(h),
      hy: sin(h)
    }, v, edge);
  }
  let u = state.root;
  let node = reverse.root;
  for (let i = 0; i < middle; i++) {
    u = append(state, u, route[i]);
  }
  for (let i = route.length - 1; i > middle; i--) {
    node = append(reverse, node, toTravelEdge(state, route[i]));
  }
  if (state.links.length >= SEARCH.maxBridges) state.links.shift();
  state.links.push({
    a: u,
    b: node,
    edge: route[middle]
  });
  if (state.best?.edges === route) state.best.split = middle;
  refreshLinks(state);
}

export function seedFromGrid(state) {
  if (state.invalid || state.trip?.arrived || state.target < 64 || state.drag && !state.drag.cut) return;
  driveGuide.seed(state, intersectsCut, seedBranches, toTravelEdge);
}

export function warmStart(state, options) {
  // Warm-start the search with any still-valid prefix of the old
  // solution. Recompute every remaining exposure against today's walls.
  let node = state.root;
  for (const [i, edge] of options.remaining.entries()) {
    if (!node || state.invalid || i >= 12) break;
    const piece = steering.portion(state, node, edge, i === 0 ? options.fraction : 0, 1);
    if (!piece) break;
    node = addSample(state, node, piece);
  }
  if (state.forwardStart && !state.invalid) {
    for (let L = min(state.scale, 1.2); L > 0.00001; L *= 0.5) {
      const edge = extend(state, state.root, 1, L, 0);
      if (edge) {
        addSample(state, state.root, edge);
        break;
      }
    }
  }
  seedMotion(state);
  seedMotion(state.reverse);
}
