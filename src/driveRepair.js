// Restore a damaged route or adapt a checked suffix to a new endpoint.

import { routeScore } from './planner/routeScore.js';
import { SEARCH, VIEW_HEIGHT } from './settings.js';
import { steering } from './steering.js';
import { cutGeometry } from './cutGeometry.js';

// A route can outlive its tree nodes. Its curves are immutable. Repair a
// neighborhood of the edit without assuming their original IDs still exist.
const { abs, min, max, floor, hypot, cos, sin, PI } = Math;
const MAX_WINDOWS = 120;
const WINDOWS_PER_STEP = 6;
const MAX_STROKE_SEGMENTS = 48;
const endpoint = edge => ({
  x: edge.x,
  y: edge.y,
  h: edge.endH,
  k: edge.endK
});

function aroundCut(state, edges) {
  const n = edges.length;
  const blocked = new Set();
  for (let i = 0; i < n; i++) {
    if (state.cuts.some(line => cutGeometry.hit(edges[i], line, line.radius))) blocked.add(i);
  }
  if (!blocked.size) return;
  const pairs = [];
  const seen = new Set();
  // Short windows can replace a severed edge. Wider windows can remove
  // whole reversing maneuvers. A swipe can damage several disjoint runs.
  windows: for (let width = 1; width <= 10; width++) {
    for (let left = 0; left < width; left++) {
      for (const i of blocked) {
        const a = i - left;
        const b = a + width;
        const key = a * (n + 1) + b;
        if (a < 0 || b > n || seen.has(key)) continue;
        pairs.push({
          a,
          b
        });
        seen.add(key);
        if (pairs.length === MAX_WINDOWS) break windows;
      }
    }
  }
  state.repairPlan = {
    knots: [state.root, ...edges.map(endpoint)],
    pairs,
    index: 0,
    after: false,
    options: edges.map((edge, i) => blocked.has(i) ? [] : [{
      b: i + 1,
      e: edge
    }])
  };
}

function solve(state, arrival, intersectsCut, considerRoute) {
  const job = state.repairPlan;
  if (!job || state.invalid) return;
  const { pairs, knots, options } = job;
  // A fresh stroke can only remove feasible candidates. Check all pieces
  // again before using a chain and again when the last exclusion expires.
  let changed = !state.cuts.length && !job.after;
  if (changed) job.after = true;
  for (let i = 0; i < WINDOWS_PER_STEP && job.index < pairs.length; i++) {
    const { a, b } = pairs[job.index++];
    if (b > a + 1 && hypot(knots[a].x - knots[b].x, knots[a].y - knots[b].y) > 15 * state.stride) continue;
    for (const sig of [1, -1]) {
      const edge = steering.connect(state, knots[a], knots[b], sig);
      if (edge) {
        options[a].push({
          b,
          e: edge
        });
        changed = true;
      }
    }
  }
  if (job.after && job.index >= pairs.length) state.repairPlan = null;
  if (!changed) return;
  // Retain a scored prefix per gear at each knot. A slower arrival
  // can avoid a shift on the next segment.
  const n = options.length;
  const paths = Array.from({
    length: n + 1
  }, () => [null, null]);
  paths[0][0] = {
    gear: state.root.gear,
    cost: 0,
    reverse: 0
  };
  for (let i = 0; i < n; i++) {
    for (const node of paths[i]) {
      if (node) {
        for (const {
          b,
          e: edge
        } of options[i]) {
          const cost = arrival(state, node, edge);
          const g = +(edge.sig < 0);
          const reverse = node.reverse + (g ? edge.length : 0);
          const score = routeScore(state, cost, reverse);
          if (score >= (state.best?.score ?? Infinity) || score >= (paths[b][g]?.score ?? Infinity) || intersectsCut(state, edge)) continue;
          paths[b][g] = {
            gear: edge.sig,
            cost, reverse, score,
            e: edge,
            prev: node
          };
        }
      }
    }
  }
  for (let node of paths[n]) {
    if (node) {
      const out = [];
      while (node.e) {
        out.push(node.e);
        node = node.prev;
      }
      considerRoute(state, out.reverse());
    }
  }
}

// Try splicing the new end onto the previously verified route. Preserve
// the exact steering state at the splice. Limit work even on a long drag.
function splice(state, prior, intersectsCut, considerRoute) {
  if (state.invalid || !prior?.edges.length) return;
  const { edges, start, goal } = prior;
  const n = edges.length;
  if (state.cuts.length && edges.some(edge => intersectsCut(state, edge))) return;
  const moved = (p, q) => hypot(p.x - q.x, p.y - q.y) > 1e-8 || abs(steering.wrap(p.h - q.h)) > 1e-8 || abs(p.k - q.k) > 1e-8;
  const fromStart = moved(state.root, start);
  const toGoal = moved(state.goal, goal);
  if (!fromStart && !toGoal) {
    considerRoute(state, edges);
    return;
  }
  if (fromStart && toGoal) return;
  for (let j = 1; j < min(n, 13); j++) {
    const i = fromStart ? j : n - j;
    const knot = endpoint(edges[i - 1]);
    const a = fromStart ? state.root : knot;
    const b = fromStart ? knot : state.goal;
    if (hypot(a.x - b.x, a.y - b.y) > 12 * state.stride) continue;
    for (const sign of [1, -1]) {
      const edge = steering.connect(state, a, b, sign);
      if (edge && !intersectsCut(state, edge)) {
        considerRoute(state, fromStart ? [edge, ...edges.slice(i)] : [...edges.slice(0, i), edge]);
      }
    }
  }
}

// Extra work is per update, never per intersected edge. Keep the last
// samples of a swipe after it fades so fresh bridges can cross it again.
function focus(state, lines) {
  const segments = state.focus?.lines ?? [];
  segments.push(...lines);
  if (segments.length > MAX_STROKE_SEGMENTS) segments.splice(0, segments.length - MAX_STROKE_SEGMENTS);
  state.focus = {
    lines: segments,
    t: state.t
  };
}

function level(state) {
  const focusArea = state.focus;
  if (!focusArea) return 0;
  const amount = min(1, (focusArea.t + 2 - state.t) / 0.8);
  if (amount <= 0) {
    state.focus = null;
    return 0;
  }
  return amount;
}

function target(state, out, i, pixels) {
  const focusArea = state.focus;
  const random = state.rand;
  if (!state.burst || random() > state.burst * (focusArea.lines ? 0.70 : 0.52)) return false;
  let x;
  let y;
  if (focusArea.lines) {
    const line = focusArea.lines[floor(random() * focusArea.lines.length)];
    const t = random();
    const theta = 2 * PI * random();
    const d = (0.25 + random()) * max(50, 2.3 * state.stride * state.ppm);
    x = (line.x + (line.X - line.x) * t + d * cos(theta)) / state.ppm;
    y = (VIEW_HEIGHT - line.y - (line.Y - line.y) * t - d * sin(theta)) / state.ppm;
  } else {
    // Sample from the heading at the moved root, and approach the same
    // endpoint from the opposite tree. Mirror frames already face inward.
    const a = focusArea.root ? state.root : state.goal;
    const d = (0.45 + random() * 5.4) * state.stride * (focusArea.root ? 1 : -1);
    const theta = a.h + (random() - 0.5) * 2.25;
    x = a.x + d * cos(theta);
    y = a.y + d * sin(theta);
  }
  out[i] = pixels ? x * state.ppm : x;
  out[i + 1] = pixels ? VIEW_HEIGHT - y * state.ppm : y;
  out[i + 2] = random() < SEARCH.reverseProbability * state.reverseScale ? -1 : 1;
  return true;
}

export const driveRepair = {
  aroundCut,
  solve,
  splice,
  focus,
  level,
  target
};
