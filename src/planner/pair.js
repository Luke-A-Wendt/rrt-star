// Manage two independent forests that share one world, one clock and one
// random stream. The forward tree owns the trip and the complete route.

import { startTrip, targetPose } from './waypoints.js';
import { steering } from '../steering.js';
import { refreshLinks } from './bridges.js';
import { DEG_TO_RAD, toTravelEdge, intersectsCut } from './geometry.js';
import { applyCosts, considerRoute } from './routes.js';
import { resetTree, refreshEndpoints, repriceTree, queueGoalChecks } from './treeLifecycle.js';

const { PI, min, abs } = Math;
const { wrap, connect } = steering;
const WORLD_FIELDS = [
  'walls', 'wallEdit', 'wallIndex', 'clearance', 'blocks', 'lattice', 'passages', 'limits',
  'stride', 'scale', 'map', 'ppm', 'cellWidth', 'cols', 'rows',
];

// The second tree grows in the goal's local reverse frame. For a pose
// (x,y,h,k) its physical pose is (x,y,h+pi,-k). A goal-side edge becomes
// h(1-t)+pi in travel order. Its gear, unsigned length and cost integrals
// are unchanged, unlike re-rooting a branch inside one tree.
export function aimAtDriver(state) {
  const reverse = state.reverse;
  const { x, y, h, k, hx, hy } = state.trip.pose;
  reverse.poses[1] = {
    x,
    y,
    h: (h / DEG_TO_RAD + 540) % 360,
    k: -k
  };
  reverse.goal = {
    x,
    y,
    h: wrap(h + PI),
    k: -k,
    gear: 0,
    hx: -hx,
    hy: -hy
  };
}

export function syncReverseTree(state) {
  const reverse = state.reverse;
  reverse.coverage = state.coverage;
  if (reverse.walls !== state.walls) {
    for (const k of WORLD_FIELDS) {
      reverse[k] = state[k];
    }
    reverse.guide = null;
  }
  reverse.poses = state.poses.map(p => ({
    x: p.x,
    y: p.y,
    h: (p.h + 180) % 360
  })).reverse();
  if (state.trip) aimAtDriver(state);
  // Grow the goal tree from the beginning of the reserved final straight.
  // Its first gear in travel order must account for the shift into that leg.
  if (state.approach) {
    const { x, y } = state.approach.entry;
    Object.assign(reverse.poses[0], {
      x,
      y,
      gear: 1
    });
  }
  reverse.a = state.a;
  reverse.b = state.b;
  applyCosts(reverse, state);
}

export function resetPair(state) {
  if (state.drag) state.drag.prior = null;
  const reverse = state.reverse;
  reverse.bound = false;
  syncReverseTree(state);
  state.K = state.a;
  state.U = state.b;
  state.links = [];
  state.bridges = 0;
  state.crossWalk = 0;
  state.convert = new WeakMap();
  resetTree(state);
  resetTree(reverse);
}

export function resetTrip(state) {
  if (state.waypoints) targetPose(state, 1);
  if (state.trip) startTrip(state);
  resetPair(state);
}
// The new start frame already exists on the goal side. Transfer the pool
// together with its entire ID namespace. UI, timestamps, GPU and query
// epochs stay with their roles. No per-node coordinate or gear changes.
const FOREST_FIELDS = [
  'p', 'root', 'nodes', 'edges', 'cells', 'xs', 'ys', 'connected', 'attached',
  'live', 'index', 'leaves', 'guide', 'finishIds', 'recent', 'walk', 'repairIndex',
  'relax', 'protect', 'joinAfter', 'reused', 'joins', 'severed', 'changes',
  'attempts', 'repriced',
];

export function swapForests(state, reprice) {
  if (state.drag) state.drag.prior = null;
  const reverse = state.reverse;
  const old = state.best;
  // A terminal edge belongs to a particular start frame and free end
  // curvature. It must never become an unchecked departure on the other side.
  for (const id of state.finishIds) {
    state.nodes[id].finish = null;
  }
  state.finishIds.clear();
  for (const key of FOREST_FIELDS) {
    const value = state[key];
    state[key] = reverse[key];
    reverse[key] = value;
  }
  syncReverseTree(state);
  refreshEndpoints(state);
  refreshEndpoints(reverse);
  state.swapUntil = state.t + 1;
  for (const link of state.links) {
    const a = link.a;
    link.a = link.b;
    link.b = a;
    link.edge = toTravelEdge(state, link.edge);
  }
  if (reprice) {
    repriceTree(state);
    repriceTree(reverse);
  } else {
    queueGoalChecks(state);
  }
  if (old && !state.invalid) {
    const route = old.edges.slice().reverse().map(edge => toTravelEdge(state, edge));
    if (!route.length || abs(steering.curvature(route[0], 0)) < 1e-8) {
      considerRoute(state, route);
      if (state.best?.edges === route && old.split !== undefined) state.best.split = route.length - 1 - old.split;
    } else {
      // The old arrival can have nonzero curvature, but the new start must
      // be straight. Re-shoot a short prefix and retain the remaining arcs.
      for (let i = 0; i < min(6, route.length); i++) {
        const node = route[i];
        for (const sig of [1, -1]) {
          const edge = connect(state, state.root, {
            x: node.x,
            y: node.y,
            h: node.endH,
            k: node.endK
          }, sig);
          if (edge && !intersectsCut(state, edge)) considerRoute(state, [edge, ...route.slice(i + 1)]);
        }
      }
    }
  }
  refreshLinks(state);
}
