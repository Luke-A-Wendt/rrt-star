// Compare feasible routes on the same time objective used for individual edges.
// Only this module promotes a candidate to the best remaining path.

import { steering } from '../steering.js';
import { toTreePose, distance, clamp, intersectsCut } from './geometry.js';

const { PI, min, abs, atan2 } = Math;
const { wrap, edgeCost, edgeTiming, signCost, connect } = steering;
const costKeys = Object.keys(steering.defaults);

export function applyCosts(tree, options) {
  let changed = false;
  for (const key of costKeys) {
    const value = options[key];
    if (value === tree[key] || !Number.isFinite(value) || value < 0 || !value && key !== 'slow' && key !== 'shift') continue;
    tree[key] = value;
    changed = true;
  }
  return changed;
}
// Equivalent distance at the nominal gear speed. Shift costs are separate.
export const weightedLength = (tree, edge) => edgeTiming(tree, edge).time / signCost(edge.sig, tree);
export const arrivalCost = (tree, node, edge) => node.cost + edgeCost(tree, node.gear, edge);

export function considerTerminalEdge(tree, node, finalEdge) {
  if (!node.live || tree.invalid || tree.best && tree.best.time <= (finalEdge ? arrivalCost(tree, node, finalEdge) : node.cost) + 1e-8) return;
  const route = finalEdge ? [finalEdge] : [];
  for (let ancestor = node; ancestor.parent >= 0; ancestor = tree.nodes[ancestor.parent]) {
    route.push(tree.edges[ancestor.id]);
  }
  considerRoute(tree, route.reverse());
}

// Count a rolling start’s initial shift, but the first gear from rest
// is free. Each travel interval is counted exactly once in its own gear.
export function routeCosts(tree, route, initialGear = 0) {
  let forward = 0, reverse = 0, forwardTime = 0, reverseTime = 0;
  let shifts = 0, prev = initialGear;
  for (const edge of route) {
    if (prev && prev !== edge.sig) shifts++;
    const duration = edgeTiming(tree, edge).time;
    if (edge.sig > 0) {
      forward += edge.length;
      forwardTime += duration;
    } else {
      reverse += edge.length;
      reverseTime += duration;
    }
    prev = edge.sig;
  }
  const shiftTime = shifts * (tree.shift ?? steering.defaults.shift);
  const time = forwardTime + reverseTime + shiftTime;
  return { time, forwardTime, reverseTime, shiftTime, forward, reverse, shifts, edges: route };
}

export function considerRoute(tree, route) {
  if (tree.trip && route.length && tree.trip.rejected.has(route[0].path)) return;
  // Automatic legs can require forward departure and a checked straight
  // approach. Apply these constraints to both direct shots and tree joins.
  if (tree.forwardStart && route[0]?.sig < 0) return;
  if (tree.options?.drive?.approachLength && !tree.approach && route.length) return;
  if (tree.approach) {
    const { entry, edge } = tree.approach;
    const last = route.at(-1);
    if (last !== edge) {
      const end = last ? {
        x: last.x,
        y: last.y,
        h: last.endH,
        k: last.endK
      } : toTreePose(tree.poses[0]);
      if (distance(end, entry) > 0.0001 || abs(wrap(end.h - entry.h)) > 1e-7 || abs(end.k) > 1e-7) return;
      route.push(edge);
    }
  }
  const best = routeCosts(tree, route, tree.trip?.pose.gear ?? tree.poses[0].gear);
  if (tree.best && tree.best.time <= best.time + 1e-8) return;
  if (!tree.best) tree.pathStart = tree.t;
  tree.best = best;
  tree.solutions++;
}

// Terminal position and heading are constraints. Curvature is free
// unless the shot joins a straight approach, where it must be zero.
export function tryGoalConnection(tree, node) {
  if (tree.backward || tree.invalid || !node.live) return;
  if (node.finish) considerTerminalEdge(tree, node, node.finish);
  const goal = tree.approach?.entry ?? tree.goal;
  const distanceToGoal = distance(node, goal);
  if (distanceToGoal < 1e-8) {
    if (abs(wrap(node.h - goal.h)) < 1e-8) considerTerminalEdge(tree, node, null);
    return;
  }
  const optimisticCost = node.cost + distanceToGoal * min(tree.forwardCost, tree.reverseCost);
  if (optimisticCost >= tree.best?.time) return;
  // Only the root tries a direct shot from outside the local neighbourhood.
  if (node.parent >= 0 && distanceToGoal > 8.8 * tree.stride) return;
  const angle = atan2(goal.y - node.y, goal.x - node.x);
  for (const sig of [1, -1]) {
    if (tree.forwardStart && node.parent < 0 && sig < 0) continue;
    const fixed = node.cost + (node.gear && node.gear !== sig ? tree.shift : 0);
    let limit = ((tree.best?.time ?? Infinity) - fixed) / signCost(sig, tree);
    if (limit <= distanceToGoal) continue;
    const along = angle + (sig < 0 ? PI : 0);
    if (abs(wrap(node.h - along)) > 2.05 || abs(wrap(goal.h - along)) > 2.05) continue;
    const extrapolate = clamp(2 * wrap(goal.h - node.h) / (distanceToGoal * sig) - node.k, -tree.a * 0.92, tree.a * 0.92);
    for (const k of tree.approach ? [0] : [0, extrapolate, tree.a * 0.48, -tree.a * 0.48]) {
      if (limit <= distanceToGoal + 1e-6) break;
      const edge = connect(tree, node, {
        ...goal,
        k
      }, sig, limit, limit);
      if (!edge || weightedLength(tree, edge) >= limit || intersectsCut(tree, edge)) continue;
      if (node.finish && arrivalCost(tree, node, node.finish) <= arrivalCost(tree, node, edge)) continue;
      node.finish = edge;
      tree.finishIds.add(node.id);
      considerTerminalEdge(tree, node, edge);
      limit = weightedLength(tree, edge);
    }
  }
}
