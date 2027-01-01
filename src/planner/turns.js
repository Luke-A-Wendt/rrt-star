// Bounded beam search at the entrance and exit of a forward corridor.
// Grow both gears at five steering settings. Each checked prefix can
// connect to a door even if it does not survive to the next iteration.
import { hasBody } from '../vehicles.js';
import { steering } from '../steering.js';

const { abs, atan2, hypot, min } = Math;
const { wrap, extend, edgeCost } = steering;
const NORMAL = { width: 24, steps: 10, length: 1.3, maxShifts: 2, rateFraction: 0.49 };
const TIGHT = { width: 32, steps: 13, length: 1, maxShifts: 2, rateFraction: 0.49 };
// A cab or bumper may run out of room on a 1.3 m stroke. Explore
// shorter checked movements and allow one more local correction.
const VEHICLE = { width: 40, steps: 14, length: 0.85, maxShifts: 4, rateFraction: 0.85 };
const SHORT_SWING = { ...VEHICLE, length: .55, steps: 18, rateFraction: .95 };
// On the final retry, allow a full 25 m of maneuvering to line up with a
// distant doorway after backing out of a narrow starting bay.
const WIDE_SWING = { ...VEHICLE, length: 1.25, steps: 20, rateFraction: .95 };
const STEERING = [0, 1, -1, 0.5, -0.5];

// Rank only the next expansion. The ordinary endpoint join and the full
// route score, including actual shifts, decide which route to use.
function rank(pose, paid, targets) {
  let score = Infinity;
  for (const target of targets) {
    const dx = target.x - pose.x, dy = target.y - pose.y;
    const bearing = atan2(dy, dx);
    const turn = abs(wrap(target.h - bearing)) + abs(wrap(pose.h - bearing));
    score = min(score, hypot(dx, dy) + 4 * turn + 0.08 * paid);
  }
  return score;
}

function similar(a, b) {
  return a.gear === b.gear && abs(wrap(a.h - b.h)) < 0.35 &&
    hypot(a.x - b.x, a.y - b.y) < 0.7 && abs(a.k - b.k) < 0.35;
}

function diverse(candidates, width) {
  const keep = [];
  candidates.sort((a, b) => a.score - b.score);
  for (const pick of candidates) {
    if (keep.some(other => similar(pick.pose, other.pose))) continue;
    keep.push(pick);
    if (keep.length === width) break;
  }
  return keep;
}

export function searchApproach(state, tree, targets, intersectsCut, join, budget) {
  const search = min(state.a, state.b) < 0.5 ? TIGHT : hasBody(state) ? VEHICLE : NORMAL;
  exploreTurns(search, state, tree, targets, intersectsCut, join, budget);
  // Small corrections fit near the frame. Longer strokes can reach a
  // bay farther down the corridor. Only retry if no door was reachable.
  if (search !== VEHICLE) return;
  for (const retry of [SHORT_SWING, WIDE_SWING]) {
    if (Number.isFinite(budget())) break;
    exploreTurns(retry, state, tree, targets, intersectsCut, join, budget);
  }
}

function exploreTurns(search, state, tree, targets, intersectsCut, join, budget) {
  const { width, steps, length, maxShifts, rateFraction } = search;
  const peak = min(0.98 * state.a, rateFraction * length * state.b);
  let beam = [{ pose: tree.root, route: [], paid: 0, shifts: 0 }];
  for (let step = 0; step < steps && beam.length; step++) {
    const candidates = [];
    for (const { pose, paid, route, shifts } of beam) {
      for (const gear of [1, -1]) {
        if (!step && tree === state && state.forwardStart && gear < 0) continue;
        const change = pose.gear && pose.gear !== gear ? 1 : 0;
        // Reserve a shift back to the forward lane when backing up.
        const pending = change + (gear < 0 ? 1 : 0);
        if (shifts + pending > maxShifts || paid + pending * state.shift >= budget()) continue;
        for (const bend of STEERING) {
          const edge = extend(tree, pose, gear, length, bend * peak);
          if (!edge || intersectsCut(state, edge)) continue;
          const cost = paid + edgeCost(state, pose.gear, edge);
          const next = { x: edge.x, y: edge.y, h: edge.endH, k: edge.endK, gear };
          const prefix = route.concat(edge);
          join(next, prefix, cost);
          candidates.push({
            pose: next, paid: cost, route: prefix, shifts: shifts + change,
            score: rank(next, cost, targets)
          });
        }
      }
    }
    beam = diverse(candidates, width);
  }
}
