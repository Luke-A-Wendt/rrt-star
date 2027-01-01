// Build a feasible seed from the grid guide. Every part must still pass the steering solver.

import { hasBody } from './vehicles.js';
import { searchApproach } from './planner/turns.js';
import { SEARCH, WALL_GRID } from './settings.js';
import { routeScore } from './planner/routeScore.js';
import { steering } from './steering.js';

const { abs, cos, sin, hypot, min, PI } = Math;
const { connect, extend, edgeCost, wrap } = steering;
// Prefer longer strokes and fewer shifts. A tilted wall near a pose may
// leave room for a short turn even when a wider swing crosses the plate.
const ALIGNMENT_STROKES = [2.1, 1.7, 1.4, 1.1, 0.8, 0.6, 0.44];

// Follow descending Dijkstra labels. At each reachable doorway, keep the
// path with fewest bends arriving in that direction. Prefer compatible
// departure and arrival tangents when several shortest corridors exist.
function doorwayPoses(state, cell, gear) {
  const {
    dist,
    choices,
    grid: {
      cols
    }
  } = state.guide;
  let level = [{
    id: cell,
    h: state.root.h,
    cost: 0
  }];
  for (let d = dist[cell]; d > 0; d--) {
    const next = new Map();
    for (const prev of level) {
      for (const id of choices(prev.id)) {
        const dir = (id - prev.id) * gear;
        const h = dir === 1 ? 0 : dir === -1 ? PI : dir > 0 ? PI / 2 : -PI / 2;
        const cost = prev.cost + (1 - cos(prev.h - h)) * (prev.prev ? 1 : 5) + (d === 1 ? 5 * (1 - cos(h - state.goal.h)) : 0);
        const key = id * 4 + (dir === 1 ? 0 : dir === -1 ? 1 : dir === cols ? 2 : 3);
        if (cost < (next.get(key)?.cost ?? Infinity)) next.set(key, {
          id,
          h,
          cost,
          prev
        });
      }
    }
    level = [...next.values()];
  }
  let end = level.reduce((a, b) => a.cost <= b.cost ? a : b);
  const path = [];
  while (end.prev) {
    const [x, y] = state.passages[end.id];
    const [X, Y] = state.passages[end.prev.id];
    path.push({
      x: (x + X) * 0.5,
      y: (y + Y) * 0.5,
      h: end.h,
      k: 0
    });
    end = end.prev;
  }
  return path.reverse();
}

// Nominal doorway poses for 4 m cells, in metres, radians and m⁻¹.
// Kinks in opposite directions cross at zero curvature. For a hairpin
// the vehicle can carry almost the full default curvature through it.
const S_BEND_TILT = 0.54;
const HAIRPIN = { offset: 0.675, curvature: 0.498 };
const CORNER = { lead: 0.87, offset: 0.104, tilt: 0.056, curvature: 0.217 };

// On a 4 m grid the default 2 m turning radius leaves little room to
// change curvature. Start steering before the doorway. These targets
// still have to pass the steering and clearance checks on every edge.
function roundBends(path, gear, grid) {
  return path.map(({
    x,
    y,
    h
  }, i) => {
    const into = i ? Math.sign(wrap(h - path[i - 1].h)) : 0;
    const out = i + 1 < path.length ? Math.sign(wrap(path[i + 1].h - h)) : 0;
    // The fitted rows can be slightly taller or shorter than 4 m.
    // Keep the hairpin at a fixed distance from the inside wall.
    const extra = (Math.abs(cos(h)) > 0.5 ? grid.dy : grid.dx) - WALL_GRID;
    const offset = HAIRPIN.offset + extra / 2;
    if (into * out < 0) return {
      x,
      y,
      h: h + (S_BEND_TILT + 0.15 * Math.max(0, extra)) * out,
      k: 0
    };
    if (into * out > 0) return {
      x: x - gear * offset * out * sin(h),
      y: y + gear * offset * out * cos(h),
      h,
      k: gear * HAIRPIN.curvature * out
    };
    const side = into + out;
    const advance = into ? CORNER.lead : out ? -CORNER.lead : 0;
    return {
      x: x + gear * (advance * cos(h) + CORNER.offset * side * sin(h)),
      y: y + gear * (advance * sin(h) - CORNER.offset * side * cos(h)),
      h: h + CORNER.tilt * (out - into),
      k: gear * CORNER.curvature * side
    };
  });
}

const tightLimits = state => min(state.a, state.b) >= 0.125 && min(state.a, state.b) < 0.5;

// If the endpoint is boxed in, change heading with symmetric three-point
// turns. The three chords sum to zero, so each turn finishes at the same
// position with zero curvature. No part of the turn is an in-place pivot.
function alignHeading(state, pose, h, gear, intersectsCut) {
  const delta = wrap(h - pose.h);
  if (Math.abs(delta) < 1e-9) return [];
  for (const L of ALIGNMENT_STROKES) {
    // Split each turn into heading changes of a, 2a, a. A cubic with
    // zero endpoint curvature needs 1.5a/L and 6a/L² on the outer arcs.
    const n = Math.ceil(Math.abs(delta) / min(2.5 * L * state.a, 0.6 * L * L * state.b));
    const a = delta / (4 * n);
    const route = [];
    let v = pose;
    for (let i = 0; i < n; i++) {
      const t = v.h;
      const p = {
        x: v.x + gear * L * cos(t + 0.5 * a),
        y: v.y + gear * L * sin(t + 0.5 * a),
        h: t + a,
        k: 0
      };
      const q = {
        x: v.x - gear * L * cos(t + 3.5 * a),
        y: v.y - gear * L * sin(t + 3.5 * a),
        h: t + 3 * a,
        k: 0
      };
      const next = {
        x: v.x,
        y: v.y,
        h: t + 4 * a,
        k: 0
      };
      const edges = [connect(state, v, p, gear), connect(state, p, q, -gear), connect(state, q, next, gear)];
      if (edges.some(edge => !edge || intersectsCut(state, edge))) break;
      route.push(...edges);
      v = next;
    }
    if (route.length === 3 * n) return route;
  }
}

// A three-point alignment needs a straight steering state. If it will
// not fit at the current pose, first make a short, checked approach.
function alignedRoute(state, root, target, gear, intersectsCut, forwardOnly) {
  const straight = abs(root.k) < 1e-9;
  const length = straight ? 0.5 : abs(root.k) / (0.98 * state.b);
  for (const sign of straight ? [0, gear, -gear] : [gear, -gear]) {
    if (forwardOnly && (sign || gear) < 0) continue;
    const route = [];
    let from = root;
    if (sign) {
      const ramp = extend(state, root, sign, length, 0);
      if (!ramp || intersectsCut(state, ramp)) continue;
      route.push(ramp);
      from = { x: ramp.x, y: ramp.y, h: ramp.endH, k: 0 };
    }
    const h = Math.atan2(gear * (target.y - from.y), gear * (target.x - from.x));
    const exit = { ...target, h };
    const edge = connect(state, { ...from, h }, exit, gear);
    if (!edge || intersectsCut(state, edge)) continue;
    const start = alignHeading(state, from, h, gear, intersectsCut);
    if (!start) continue;
    const end = alignHeading(state, exit, target.h, gear, intersectsCut);
    if (end) return [...route, ...start, edge, ...end];
  }
}

// An odd number of alternating, identical strokes can reverse the heading
// without any net displacement. Each stroke turns through π/count. Its
// curvature ramps up, holds, then ramps down to zero before shifting.
function halfTurn(state, root, first, turn, count, intersectsCut) {
  const angle = PI / count;
  const rate = 0.95 * state.b;
  const peak = min(0.95 * state.a, Math.sqrt(angle * rate));
  const ramp = peak / rate;
  const hold = angle / peak - ramp;
  const route = [];
  let v = root;
  let paid = 0;
  for (let i = 0; i < count; i++) {
    const gear = i % 2 ? -first : first;
    const k = turn * gear * peak;
    for (const [length, endK] of [[ramp, k], [hold, k], [ramp, 0]]) {
      if (length <= 1e-8) continue;
      const edge = extend(state, v, gear, length, endK);
      if (!edge || intersectsCut(state, edge)) return;
      paid += edgeCost(state, v.gear, edge);
      route.push(edge);
      v = { x: edge.x, y: edge.y, h: edge.endH, k: edge.endK, gear };
    }
  }
  return { end: v, route, paid };
}

// Attach an exact root or a surviving local branch to the corridor. Run
// this same search in the goal tree's local frame for its terminal leg.
function approach(world, tree, chain, gear, intersectsCut, tight = false, refine = false) {
  const back = tree === world.reverse;
  // Validate terminal manoeuvres in their own tree frame.
  const state = tree;
  const { root, p, nodes } = tree;
  const count = min(4, Math.ceil(chain.length / 2));
  const targets = back ? chain.slice(-count).reverse().map(q => ({
    ...q,
    h: wrap(q.h + PI),
    k: -q.k
  })) : chain.slice(0, count);
  const rate = steering.signCost(gear, state);
  // A skipped doorway saves the distance along both legs of the lane.
  // Adjacent passages can be very different lengths.
  const credit = [0];
  for (let i = 1; i < targets.length; i++) {
    const a = targets[i - 1], b = targets[i];
    credit.push(credit[i - 1] + rate * (abs(b.x - a.x) + abs(b.y - a.y)));
  }
  let best = null;
  function join(v, prefix, paid) {
    for (let i = targets.length - 1; i >= 0; i--) {
      const target = targets[i];
      const d = hypot(target.x - v.x, target.y - v.y);
      const fixed = paid - credit[i];
      if (best && fixed + d * rate >= best.rank) continue;
      const edge = connect(state, v, target, gear);
      if (!edge || intersectsCut(state, edge)) continue;
      const rank = fixed + edgeCost(state, v.gear, edge);
      if (best && rank >= best.rank) continue;
      const route = prefix ? prefix.slice() : [];
      if (!prefix) {
        for (let u = v; u.parent >= 0; u = nodes[u.parent]) {
          route.push(tree.edges[u.id]);
        }
        route.reverse();
      }
      route.push(edge);
      best = {
        route,
        index: i,
        rank
      };
    }
  }
  join(root, null, 0);
  if (best && best.rank < state.shift) return best;
  // A near-wall pose or nonzero incoming curvature can make the first
  // door unreachable in one shot. First reuse the live forest.
  let used = 0;
  for (let i = 0; i < p.n && used < 32; i++) {
    const v = nodes[p.ids[i]];
    if (!v.live || v === root || hypot(v.x - root.x, v.y - root.y) > 10) continue;
    if (best && v.cost >= best.rank + credit.at(-1)) continue;
    used++;
    join(v, null, v.cost);
  }
  if (best && best.rank < state.shift) return best;
  // Alternate gear only at a real knot. Every change of curvature takes
  // arc length. An optional half-stroke centres the turn in the free cell.
  function tryTurn(turn, length, first, center, extra) {
    if (!back && state.forwardStart && (center ? -first : first) < 0) return;
    let v = root;
    let paid = 0;
    const route = [];
    for (let i = -center; i < (tight ? 38 : 10); i++) {
      if (best && paid >= best.rank + credit.at(-1)) break;
      const sign = i >= 0 && i % 4 < 2 ? first : -first;
      const k = i % 2 ? 0 : turn * sign * 0.94 * min(state.a, length * state.b);
      const distance = length + (i === 0 || i === 1 ? extra : 0);
      const edge = extend(state, v, sign, distance, k);
      if (!edge || intersectsCut(state, edge)) break;
      paid += edgeCost(state, v.gear, edge);
      route.push(edge);
      v = { x: edge.x, y: edge.y, h: edge.endH, k: edge.endK, gear: sign };
      join(v, route, paid);
    }
  }
  const delta = wrap(targets[0].h - root.h);
  const toward = delta < 0 ? -1 : 1;
  const lengths = tight ? [0.9, 0.68, 1.1, 1.2, 1.35] : [0.9, 0.68, 1.1];
  // Facing away from the faster lane, the nearer wall may block the
  // shortest rotation. Try both sides and a longer initial swing.
  const turnaround = abs(delta) > PI / 2 && rate < steering.signCost(-gear, state);
  if (turnaround && abs(root.k) < 1e-9) {
    for (const count of [3, 5]) {
      for (const first of [gear, -gear]) {
        if (!back && state.forwardStart && first < 0) continue;
        for (const side of [toward, -toward]) {
          const turn = halfTurn(state, root, first, side, count, intersectsCut);
          if (turn) join(turn.end, turn.route, turn.paid);
        }
      }
    }
  }
  for (const length of lengths) {
    for (const first of [-gear, gear]) {
      for (let center = 0; center <= Number(tight); center++) {
        tryTurn(toward, length, first, center, 0);
        if (!turnaround) continue;
        tryTurn(-toward, length, first, center, 0);
        tryTurn(toward, length, first, center, 1);
        tryTurn(-toward, length, first, center, 1);
      }
    }
  }
  if (refine) {
    const budget = () => best ? best.rank + credit.at(-1) : Infinity;
    searchApproach(world, tree, targets, intersectsCut, join, budget);
  }
  // The alignment fallback finishes at zero curvature. A rounded door
  // with nonzero curvature needs an exact steering connection instead.
  if (!best && tight && !targets[0].k) {
    const route = alignedRoute(state, root, targets[0], gear, intersectsCut, !back && state.forwardStart);
    if (route) return { index: 0, route };
  }
  return best;
}

// A narrow corner may not fit a single reverse stroke. Swing around a
// point just inside the junction. Each reversal lies on a common circle
// and points along its radius, so each chord bisects its two headings.
const SWINGS = [[1.35, 0.16], [1.05, 0.12], [0.86, 0.08], [0.54, 0.245], [0.38, 0.09], [0.28, 0]];
// At a diagonal wall the space available changes along the turn. Try a
// different inset before shrinking the swing. The smallest radius stays
// inside the 0.11 m buffer at a guide point with 1 m vehicle clearance.
// These extra reversals are a last resort for an unreached doorway.
const RECOVERY_SWINGS = [...SWINGS, [0.52, 0.21], [0.48, 0.15], [0.32, 0.1],
  [0.24, 0.07], [0.17, 0.035], [0.105, 0]];

// Try a single shift at the outer corner, or a symmetric multipoint
// turn if the car has to exit in the same gear. These are only steering
// targets. Every arc still needs full bounds, wall and cut checks.
function connectCorner(state, a, b, gear, change, intersectsCut, swings) {
  const turn = wrap(b.h - a.h);
  if (Math.abs(Math.abs(turn) - PI / 2) > 1e-6) return;
  const ux = gear * cos(a.h);
  const uy = gear * sin(a.h);
  const vx = gear * cos(b.h);
  const vy = gear * sin(b.h);
  // Project the displacement onto each perpendicular lane. The incoming
  // and outgoing doors need not be equidistant from their intersection.
  const dx = b.x - a.x, dy = b.y - a.y;
  const incoming = dx * ux + dy * uy;
  const outgoing = dx * vx + dy * vy;
  const center = { x: a.x + incoming * ux, y: a.y + incoming * uy, h: a.h, k: 0 };
  if (change) {
    const d = 1.82;
    const p = {
      x: center.x + d * (ux + vx),
      y: center.y + d * (uy + vy),
      h: a.h + turn / 2,
      k: 0
    };
    return [connect(state, a, p, gear), connect(state, p, b, -gear)];
  }
  for (const [radius, inset] of swings) {
    // The first and last chords must also bisect their endpoint headings.
    const entry = 2 * Math.atan(inset / (incoming - radius - inset));
    const exit = PI / 2 - 2 * Math.atan(inset / (outgoing - radius - inset));
    if (entry < 0 || exit > PI / 2 || entry >= exit) continue;
    // A cubic heading with zero endpoint curvature needs 1.5θ/L for
    // curvature and 6θ/L² for rate. Each chord spans at least 1.84 radii.
    const angle = min(0.8, 1.22 * radius * state.a, 0.56 * radius * radius * state.b);
    // Start and finish in the original gear with an odd number of strokes in between.
    const count = Math.ceil((exit - entry) / angle) | 1;
    // A tiny guide swing can demand hundreds of shifts at just one
    // corner. Let the trees explore a wider turn before using that seed.
    if (hasBody(state) && !tightLimits(state) && count > 7) continue;
    let v = a;
    const route = [];
    for (let i = 0; i <= count; i++) {
      const t = entry + (exit - entry) * i / count;
      const sign = i % 2 ? -1 : 1;
      const dx = sign * radius * cos(t) - inset;
      const dy = sign * radius * sin(t) + inset;
      const p = {
        x: center.x + dx * ux + dy * vx,
        y: center.y + dx * uy + dy * vy,
        h: a.h + Math.sign(turn) * t,
        k: 0
      };
      const edge = connect(state, v, p, sign * gear);
      if (!edge || intersectsCut(state, edge)) break;
      route.push(edge);
      v = p;
    }
    if (route.length !== count + 1) continue;
    const exitEdge = connect(state, v, b, gear);
    if (exitEdge) return [...route, exitEdge];
  }
}

// Keep the cheapest arrival in each gear at every doorway. This lets
// long, smooth shots skip several turns and avoids charging two gear
// shifts at a bend when the following passage can be taken in reverse.
function tightCorridor(state, chain, intersectsCut, toTravelEdge, refine = false) {
  const lanes = [chain, chain.map(p => ({
    ...p,
    h: wrap(p.h + PI)
  }))];
  const reach = [[], []];
  const count = chain.length;
  function offer(row, i, prev, edges) {
    if (!edges) return;
    let time = prev?.time ?? 0;
    let reverse = prev?.reverse ?? 0;
    let gear = prev?.gear ?? state.root.gear;
    for (const edge of edges) {
      if (!edge || intersectsCut(state, edge)) return;
      time += edgeCost(state, gear, edge);
      if (edge.sig < 0) reverse += edge.length;
      gear = edge.sig;
    }
    const score = routeScore(state, time, reverse);
    if (score < (row[i]?.score ?? Infinity)) row[i] = {
      score, reverse,
      prev,
      edges,
      time,
      gear
    };
  }
  for (const side of [0, 1]) {
    const start = approach(state, state, lanes[side], side ? -1 : 1, intersectsCut, true, refine && !side);
    if (start) offer(reach[side], start.index, null, start.route);
  }
  const finish = [];
  for (let i = 0; i < count; i++) {
    for (const side of [0, 1]) {
      const prev = reach[side][i];
      if (!prev) continue;
      const lane = lanes[side];
      const a = lane[i];
      const gear = side ? -1 : 1;
      for (let j = i + 1; j <= min(i + 6, count - 1); j++) {
        const edge = connect(state, a, lane[j], gear);
        if (edge) offer(reach[side], j, prev, [edge]);
      }
      if (i + 1 < count) for (const out of [side, 1 - side]) {
        const swings = reach[out][i + 1] ? SWINGS : RECOVERY_SWINGS;
        const edges = connectCorner(state, a, lanes[out][i + 1], gear, side !== out, intersectsCut, swings);
        offer(reach[out], i + 1, prev, edges);
      }
    }
  }
  for (const side of [0, 1]) {
    const end = approach(state, state.reverse, lanes[side], side ? -1 : 1, intersectsCut, true, refine && !side);
    const prev = end && reach[side][count - 1 - end.index];
    if (prev) {
      offer(finish, 0, prev, end.route.reverse().map(edge => toTravelEdge(state, edge)));
    }
  }
  if (!finish[0]) return;
  const parts = [];
  for (let p = finish[0]; p; p = p.prev) {
    parts.push(p.edges);
  }
  return parts.reverse().flat();
}

// A long dead end may leave no turning room at the root. Back along
// the lane to a wider junction, make a checked half-turn there and
// resume in the faster gear. The goal tree performs this in its own frame.
function turnInBay(world, tree, chain, intersectsCut) {
  const back = tree === world.reverse;
  const opposite = p => ({ ...p, h: wrap(p.h + PI), k: -p.k });
  const backup = chain.map(opposite);
  const entry = approach(world, tree, backup, -1, intersectsCut, false);
  if (!entry) return;
  const route = entry.route;
  const target = i => back ? chain[chain.length - i - 1] : backup[i];
  const limit = min(9, Math.ceil(chain.length / 2));
  for (let index = entry.index; index < limit; index++) {
    const from = target(index);
    if (index > entry.index) {
      const edge = connect(tree, target(index - 1), from, -1);
      if (!edge || intersectsCut(tree, edge)) break;
      route.push(edge);
    }
    if (from.k) continue;
    for (const strokes of [3, 5]) {
      for (const gear of [-1, 1]) {
        for (const turn of [1, -1]) {
          const turnaround = halfTurn(tree, from, gear, turn, strokes, intersectsCut);
          // Symmetry cancels the net translation. Check numerical drift
          // before attaching the turned vehicle to the forward lane.
          if (turnaround && hypot(turnaround.end.x - from.x, turnaround.end.y - from.y) < 2e-5) {
            return { index, route: route.concat(turnaround.route) };
          }
        }
      }
    }
  }
}

function corridor(state, path, gear, intersectsCut, toTravelEdge, refine = false) {
  const limit = min(state.a, state.b);
  // In wider cells connect doorway midpoints at zero curvature. The
  // steering solver fits the complete turn between the two doorways.
  const compact = Math.min(state.lattice.dx, state.lattice.dy) < 5.7;
  const chain = compact && limit >= 0.5 && limit < 0.6 ? roundBends(path, gear, state.lattice) : path;
  // Resolve a difficult endpoint locally before replacing a whole chain
  // of smooth bends with gear changes at the intervening doorways.
  function attach(tree) {
    const direct = approach(state, tree, chain, gear, intersectsCut, false, refine);
    if (direct || steering.signCost(gear, state) >= steering.signCost(-gear, state)) return direct;
    const tight = approach(state, tree, chain, gear, intersectsCut, true);
    if (tight || !refine || gear < 0 || !hasBody(state)) return tight;
    return turnInBay(state, tree, chain, intersectsCut);
  }
  const start = attach(state);
  if (!start) return;
  const end = attach(state.reverse);
  if (!end) return;
  const edges = start.route;
  const last = chain.length - 1 - end.index;
  // Consecutive normal tangents fit a smooth right angle inside one cell.
  // Take longer checked connections on straights and across open junctions.
  for (let i = start.index; i < last;) {
    let j = min(last, i + 3);
    for (; j > i; j--) {
      const edge = connect(state, chain[i], chain[j], gear);
      if (edge && !intersectsCut(state, edge)) {
        edges.push(edge);
        break;
      }
    }
    if (j === i) return;
    i = j;
  }
  for (let i = end.route.length - 1; i >= 0; i--) {
    edges.push(toTravelEdge(state, end.route[i]));
  }
  return edges;
}

// A bridge, a repair or a reused branch can become the first long
// backup after the guide has already run. Retry once per new cell,
// never on every tick while a driver backs out of a narrow corridor.
function backingAcrossMap(state) {
  const plan = state.best;
  return state.forwardCost < state.reverseCost && plan &&
    plan.reverse > SEARCH.reverseAllowance && plan.reverse > plan.forward;
}

export function seed(state, intersectsCut, considerRoute, toTravelEdge) {
  const guide = state.guide;
  if (!guide || state.approach) return;
  const cell = guide.startCell(state.root);
  if (guide.dist[cell] < 0) return;
  // A wall change installs a fresh guide. Keep normal RRT* optimization
  // running between changes, retrying a failed join as local trees grow.
  if (guide.attempt !== undefined && guide.version === state.version) {
    if (state.frame - guide.attempt < 8) return;
    if (state.best && (!backingAcrossMap(state) || guide.backupCell === cell)) return;
  }
  guide.backupCell = backingAcrossMap(state) ? cell : undefined;
  guide.version = state.version;
  guide.attempt = state.frame;
  // A reduction near the goal can leave both poses in the same cell.
  // There is no doorway to seed, so align directly with the goal.
  if (guide.dist[cell] === 0) {
    if (!state.best && tightLimits(state) && !state.goal.k) {
      for (const gear of [1, -1]) {
        const route = alignedRoute(state, state.root, state.goal, gear, intersectsCut, state.forwardStart);
        if (route) considerRoute(state, route);
      }
    }
    return;
  }
  const doors = doorwayPoses(state, cell, 1);
  const tight = tightLimits(state);
  if (!tight || state.lattice.dx >= 6) {
    // Test both cruising gears even when the previous leg supplied an
    // immediately usable route. Carry its actual gear into every comparison.
    const first = state.forwardCost <= state.reverseCost ? 1 : -1;
    const lowerBound = hypot(state.goal.x - state.root.x, state.goal.y - state.root.y) * steering.signCost(first, state);
    for (const gear of [first, -first]) {
      if (state.best?.score <= lowerBound + 1e-8) return;
      const chain = gear > 0 ? doors : doorwayPoses(state, cell, gear);
      const route = corridor(state, chain, gear, intersectsCut, toTravelEdge);
      if (route) considerRoute(state, route);
    }

    // A forward plan with many shifts can also be improved by turning
    // more efficiently near the two endpoints.
    const needsTurn = state.best
      ? state.best.reverse > SEARCH.reverseAllowance || state.best.shifts >= 5
      : hasBody(state) && !state.cuts.length && guide.turnCell !== cell;
    if (state.forwardCost < state.reverseCost && needsTurn) {
      guide.turnCell = cell;
      guide.backupCell = cell;
      const route = corridor(state, doors, 1, intersectsCut, toTravelEdge, true);
      if (route) considerRoute(state, route);
    }
    if (state.cuts.length) return;
    // Try changing gears at intermediate doors if the slow sections
    // could pay for a half-turn and two shifts at nominal speed.
    if (state.best) {
      const slowerDistance = first > 0 ? state.best.reverse : state.best.forward;
      const savings = slowerDistance * abs(state.reverseCost - state.forwardCost);
      if (savings <= 2 * state.shift || slowerDistance < PI / state.a) return;
    }
  }
  const route = tightCorridor(state, doors, intersectsCut, toTravelEdge);
  if (route) considerRoute(state, route);
  if (backingAcrossMap(state)) {
    guide.backupCell = cell;
    const refined = tightCorridor(state, doors, intersectsCut, toTravelEdge, true);
    if (refined) considerRoute(state, refined);
  }
}
