// Edge times give lower bounds. Complete routes also account for long backups.
// Only this module promotes a candidate to the best remaining path.

import { prepareArrival, straight } from './arrival.js';
import { routeScore } from './routeScore.js';
import { steering, withinSteeringLimits } from '../steering.js';
import { toTreePose, distance, intersectsCut } from './geometry.js';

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
  if (!node.live || tree.invalid || tree.best && tree.best.score <= (finalEdge ? arrivalCost(tree, node, finalEdge) : node.cost) + 1e-8) return;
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
  const score = routeScore(tree, time, reverse);
  return { score, time, forwardTime, reverseTime, shiftTime, forward, reverse, shifts, edges: route };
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
  // Recheck the stored extrema against today's limits before scoring,
  // including guide seeds and branches retained across edits.
  for (const edge of route) if (!withinSteeringLimits(tree, edge)) return;
  if (!prepareArrival(tree, route)) return;
  const best = routeCosts(tree, route, tree.trip?.pose.gear ?? tree.poses[0].gear);
  if (tree.best && tree.best.score <= best.score + 1e-8) return;
  if (!tree.best) tree.pathStart = tree.t;
  tree.best = best;
  tree.solutions++;
}

// Direct shots use the same straight terminal pose as the backward root.
export function tryGoalConnection(tree, node) {
  if (tree.backward || tree.invalid || !node.live) return;
  if (node.finish) considerTerminalEdge(tree, node, node.finish);
  const goal = tree.approach?.entry ?? tree.goal;
  const distanceToGoal = distance(node, goal);
  if (distanceToGoal < 1e-8) {
    if (straight(node.k) && abs(wrap(node.h - goal.h)) < 1e-8) considerTerminalEdge(tree, node, null);
    return;
  }
  const optimisticCost = node.cost + distanceToGoal * min(tree.forwardCost, tree.reverseCost);
  if (optimisticCost >= tree.best?.score) return;
  // Only the root tries a direct shot from outside the local neighbourhood.
  if (node.parent >= 0 && distanceToGoal > 8.8 * tree.stride) return;
  const angle = atan2(goal.y - node.y, goal.x - node.x);
  for (const sig of [1, -1]) {
    if (tree.forwardStart && node.parent < 0 && sig < 0) continue;
    const fixed = node.cost + (node.gear && node.gear !== sig ? tree.shift : 0);
    const limit = ((tree.best?.score ?? Infinity) - fixed) / signCost(sig, tree);
    if (limit <= distanceToGoal) continue;
    const along = angle + (sig < 0 ? PI : 0);
    if (abs(wrap(node.h - along)) > 2.05 || abs(wrap(goal.h - along)) > 2.05) continue;
    const edge = connect(tree, node, goal, sig, limit, limit);
    if (!edge || weightedLength(tree, edge) >= limit || intersectsCut(tree, edge)) continue;
    if (node.finish && arrivalCost(tree, node, node.finish) <= arrivalCost(tree, node, edge)) continue;
    node.finish = edge;
    tree.finishIds.add(node.id);
    considerTerminalEdge(tree, node, edge);
  }
}
