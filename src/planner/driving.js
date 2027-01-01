// Consume checked arc length and move the forward root. The trail keeps
// its original starting point as the driver advances. The reverse tree aims at the driver.

import { driveGuide } from '../driveGuide.js';
import { driveIndex } from '../driveIndex.js';
import { driveLeaves } from '../driveLeaves.js';
import { consumeTime } from '../driveTrip.js';
import { defaultPlayback } from '../driveMaps.js';
import { steering, withinCurvature } from '../steering.js';
import { intersectsCut, reverseEdge } from './geometry.js';
import { connectWithinBudget } from './neighbours.js';
import { aimAtDriver } from './pair.js';
import { arrivalCost } from './routes.js';
import { pruneToCapacity, removeChild, updateNode, insertNode, eraseLeaf } from './topology.js';
import { repriceTree } from './treeLifecycle.js';

// Split the driven edge at the car. Keep each surviving branch in the same
// pool, with its original ID. Branches behind the car remain possible via
// the checked reverse of the last movement, including the cost of shifting.
function advanceRoot(state, { pose, original, piece, rest }) {
  if (state.p.n === state.p.capacity) pruneToCapacity(state, state.p.capacity - 1, state.reverse);
  const oldRoot = state.root;
  let child = null;
  for (const id of oldRoot.children) {
    if (state.edges[id].path === original.path) {
      child = state.nodes[id];
      removeChild(state, oldRoot, id);
      break;
    }
  }
  if (child && !rest) {
    child.parent = -1;
    driveIndex.edge(state, child.id, null);
    updateNode(state, child, 0, pose.gear);
    state.root = child;
  } else {
    state.root = insertNode(state, pose, null, null);
    if (child) {
      child.parent = state.root.id;
      state.root.children.add(child.id);
      driveIndex.edge(state, child.id, rest);
      updateNode(state, child, arrivalCost(state, state.root, rest), rest.sig);
    }
  }
  if (oldRoot.children.size) {
    oldRoot.parent = state.root.id;
    state.root.children.add(oldRoot.id);
    const back = reverseEdge(state, piece);
    driveIndex.edge(state, oldRoot.id, back);
    updateNode(state, oldRoot, arrivalCost(state, state.root, back), back.sig);
    // Try reaching other forward branches in the current gear before
    // charging for the two shifts needed to go via the previous root.
    let budget = 12;
    for (const id of oldRoot.children) {
      const node = state.nodes[id];
      if (node.gear !== pose.gear) continue;
      if (--budget < 0) break;
      const edge = connectWithinBudget(state, state.root, node, pose.gear, arrivalCost(state, oldRoot, state.edges[id]));
      if (!edge) continue;
      removeChild(state, oldRoot, id);
      node.parent = state.root.id;
      state.root.children.add(id);
      driveIndex.edge(state, id, edge);
      updateNode(state, node, arrivalCost(state, state.root, edge), edge.sig);
      state.changes++;
    }
  } else {
    eraseLeaf(state, oldRoot);
  }
  driveLeaves.track(state, state.root);
}

function frameSeconds(state) {
  const playback = state.options?.drive?.playback ?? defaultPlayback(state.map);
  return state.dt * playback;
}

export function needsUnwind(state) {
  const trip = state.trip;
  return trip && !trip.arrived && !withinCurvature(trip.pose.k, state.a);
}

// A tighter slider cannot change the curvature of the arc just driven.
// Only this linear ramp may start above the requested cap. Its magnitude
// decreases at a bounded rate and no part is offered to either search tree.
export function unwindSteering(state) {
  if (state.invalid || (state.drag && !state.drag.cut)) return;
  const from = state.trip.pose;
  const magnitude = Math.abs(from.k);
  const first = from.gear || 1;
  // Give the inherited value just enough headroom for the strict bound.
  // Keep the selected limit on the planner and both plots throughout.
  const motion = { ...state, a: magnitude * (1 + 1e-8) };
  const rate = 0.98 * state.b;
  // Prefer a complete release. In confined space, shorter strokes can
  // alternate gears while still reducing curvature on every update.
  for (let fraction = 1; fraction >= 1 / 1024; fraction /= 2) {
    const length = fraction * magnitude / rate;
    for (const gear of [first, -first]) {
      const edge = steering.extend(motion, from, gear, length, from.k * (1 - fraction));
      if (!edge || intersectsCut(state, edge)) continue;
      motion.best = { edges: [edge] };
      const { steps } = consumeTime(motion, frameSeconds(state), false);
      if (!steps.length) continue;
      advanceRoot(state, steps[0]);
      aimAtDriver(state);
      state.reverse.guide = driveGuide.build(state.reverse);
      return steps;
    }
  }
}

export function advanceTrip(state) {
  const trip = state.trip;
  if (!trip || trip.arrived || state.invalid || !state.best || state.drag && !state.drag.cut) return;
  // Playback scales motion time while the planner still charges for shifts.
  const { steps, tail } = consumeTime(state, frameSeconds(state));
  if (!tail) {
    state.best = null;
    state.pathStart = state.t;
    state.focus = {
      root: true,
      t: state.t
    };
  }
  if (!steps.length) return;
  state.repairPlan = null;
  state.best = null;
  for (const step of steps) {
    advanceRoot(state, step);
  }
  aimAtDriver(state);
  state.reverse.guide = driveGuide.build(state.reverse);
  // Reprice once per tick, even when crossing several knots. A saved
  // bridge or a fresh shot can now improve the suffix from the new root.
  repriceTree(state, tail, true);
  return steps;
}
