// One tree extension chooses a parent, inserts a feasible edge and rewires
// nearby nodes. Keep random draws in order for reproducible searches.

import { driveGuide } from '../driveGuide.js';
import { driveIndex } from '../driveIndex.js';
import { driveRepair } from '../driveRepair.js';
import { BASE_WIDTH, BASE_HEIGHT, SEARCH, VIEW_HEIGHT } from '../settings.js';
import { steering } from '../steering.js';
import { intersectsCut, clamp } from './geometry.js';
import { findNeighbours, connectWithinBudget, bridgeDetachedBranch, repairBranches, improveConnections } from './neighbours.js';
import { arrivalCost, tryGoalConnection } from './routes.js';
import { insertNode, rewireNode, pruneToCapacity } from './topology.js';

const { sin, cos, hypot, min, max, floor, atan2 } = Math;
const { wrap, connect, extend } = steering;

// Cumulative thresholds for goal approach, exact goal and doorway samples.
// The remaining probability is uniform over the interior of the board.
const APPROACH_THRESHOLD = 0.19;
const GOAL_THRESHOLD = 0.24;
const DOORWAY_THRESHOLD = 0.42;
const EXPLORE_PROBABILITY = 0.16;
const RANDOM_CURVATURE_PROBABILITY = 0.26;
const STEERING_MARGIN = 0.985;
const NO_PARENT = 0xffffffff;

export function addSample(tree, source, edge) {
  // Don't let a cheaper reverse departure displace the forward branch
  // needed for the next goal. Reversing from later nodes remains legal.
  if (tree.forwardStart && source === tree.root && edge.sig < 0) return;
  if (intersectsCut(tree, edge)) return;
  const pose = {
    x: edge.x,
    y: edge.y,
    h: edge.endH,
    k: edge.endK,
    gear: edge.sig
  };
  pose.hx = cos(pose.h);
  pose.hy = sin(pose.h);
  const neighbors = findNeighbours(tree, pose);
  if (!neighbors) return;
  let parent = source;
  let cost = arrivalCost(tree, parent, edge);
  // Pick the cheapest feasible parent, then attempt the directed, opposite
  // connection for rewiring. Never reverse an edge by just flipping its ID.
  const neighbourCount = neighbors.length;
  const start = floor(tree.rand() * neighbourCount);
  // Once a solution exists, grow the rewire budget logarithmically with
  // the pool. Still try a broad set during exploration and after a cut.
  const optimizing = (tree.best || tree.bound) && tree.p.n > 256 && tree.live === tree.p.n;
  const count = min(neighbourCount, optimizing ? 2 * Math.ceil(Math.log2(tree.p.n)) : 44);
  for (let j = 0; j < count; j++) {
    const candidate = tree.nodes[neighbors[(start + j) % neighbourCount]];
    if (!candidate.live || candidate === source || candidate.cost >= cost) continue;
    const incoming = connectWithinBudget(tree, candidate, pose, pose.gear, cost);
    if (incoming) {
      parent = candidate;
      edge = incoming;
      cost = arrivalCost(tree, candidate, incoming);
    }
  }

  const node = insertNode(tree, pose, parent, edge);
  for (let j = 0; j < count; j++) {
    const candidate = tree.nodes[neighbors[(start + j) % neighbourCount]];
    if (!candidate.live || candidate.cost <= cost || candidate === parent) continue;
    const outgoing = connectWithinBudget(tree, node, candidate, candidate.gear, candidate.cost);
    if (outgoing) rewireNode(tree, candidate, node, outgoing);
  }
  if (tree.live < tree.p.n && tree.t >= tree.joinAfter) bridgeDetachedBranch(tree, node, neighbors, 12);
  return node;
}

export function sampleTarget(tree, out, i, pixels) {
  if (tree.burst && driveRepair.target(tree, out, i, pixels)) return;
  const random = tree.rand;
  const goal = tree.goal;
  const choice = random();
  let x = 0.9 + (BASE_WIDTH * tree.scale - 1.8) * random();
  let y = 0.9 + (BASE_HEIGHT * tree.scale - 1.8) * random();
  if (choice < APPROACH_THRESHOLD) {
    const l = (0.2 + 4.8 * random()) * tree.stride;
    const side = (random() - 0.5) * 1.65 * tree.stride;
    x = goal.x - l * goal.hx - side * goal.hy;
    y = goal.y - l * goal.hy + side * goal.hx;
  } else if (choice < GOAL_THRESHOLD) {
    x = goal.x;
    y = goal.y;
  } else if (choice < DOORWAY_THRESHOLD) {
    // Sample around doorways and deep recesses as well as in free space.
    const a = tree.passages[floor(random() * tree.passages.length)];
    x = a[0] + (random() - 0.5) * 2;
    y = a[1] + (random() - 0.5) * 2;
  }
  const sig = random() < SEARCH.reverseProbability * tree.reverseScale ? -1 : 1;
  out[i] = pixels ? x * tree.ppm : x;
  out[i + 1] = pixels ? VIEW_HEIGHT - y * tree.ppm : y;
  out[i + 2] = sig;
}

function extendTowardGuide(tree, target) {
  const random = tree.rand;
  const { v: source, x, y, h } = target;
  const gear = random() < 0.08 * tree.reverseScale ? -1 : 1;
  const edge = connect(tree, source, { x, y, h, k: 0 }, gear, 4.2 * tree.scale);
  if (edge) {
    addSample(tree, source, edge);
    return;
  }

  // Sample a local curvature ramp if the pose-to-pose solve fails.
  const dx = x - source.x;
  const dy = y - source.y;
  const angle = wrap(atan2(gear * dy, gear * dx) - source.h);
  const length = min((0.9 + random() * 1.4) * tree.stride, max(0.45, hypot(dy, dx)));
  const desired = 3 * angle / (gear * length) - 1.4 * source.k + (random() - 0.5) * 0.25;
  const k = clamp(desired, -tree.a * 0.94, tree.a * 0.94);
  const ramp = extend(tree, source, gear, length, k);
  if (ramp) addSample(tree, source, ramp);
}

function extendTree(tree) {
  const random = tree.rand;
  tree.attempts++;
  if (tree.guide && random() < (tree.best || tree.bound ? 0.07 : 0.19)) {
    const target = driveGuide.sample(tree);
    if (target) return extendTowardGuide(tree, target);
  }

  let x;
  let y;
  let sig;
  let node;
  const batch = tree.batch;
  if (batch && tree.cursor < tree.stop) {
    const j = tree.cursor++;
    const queries = batch.queries;
    const id = batch.ids[j];
    x = queries[4 * j] / tree.ppm;
    y = (VIEW_HEIGHT - queries[4 * j + 1]) / tree.ppm;
    sig = queries[4 * j + 2];
    // A result references the snapshot from an earlier frame. Neither
    // recycling the ID nor detaching its component may resurrect it.
    const valid = id !== NO_PARENT && tree.p.find(id, batch.gens[j]) >= 0;
    if (valid && tree.nodes[id]?.live) node = tree.nodes[id];
  } else {
    sampleTarget(tree, tree.probe, 0, false);
    x = tree.probe[0];
    y = tree.probe[1];
    sig = tree.probe[2];
  }
  const explore = random() < EXPLORE_PROBABILITY ? tree.nodes[tree.p.ids[floor(random() * tree.p.n)]] : null;
  if (explore?.live) {
    node = explore;
  } else if (node) {
    tree.gpuHits++;
  } else {
    node = driveIndex.nearest(tree, tree.ppm * x, VIEW_HEIGHT - tree.ppm * y, sig);
    tree.cpuHits++;
  }
  const dx = x - node.x;
  const dy = y - node.y;
  const separation = hypot(dx, dy);
  const turn = wrap(atan2(sig * dy, sig * dx) - node.h);
  const length = clamp(separation, 0.65, (1.6 + 1.35 * random()) * tree.stride) * (0.62 + 0.38 * random());
  const limit = tree.a * STEERING_MARGIN;
  const maxChange = tree.b * length * STEERING_MARGIN;
  const desired = 4 * turn / (sig * length) - 2 * node.k;
  const targetK = random() < RANDOM_CURVATURE_PROBABILITY
    ? (random() * 2 - 1) * limit
    : desired + (random() - 0.5) * 0.42 * limit / tree.stride;
  const k = clamp(targetK, max(-limit, node.k - maxChange), min(limit, node.k + maxChange));
  const edge = extend(tree, node, sig, length, k);
  if (edge) addSample(tree, node, edge);
}

export function stepTree(tree, samples, capacity, other) {
  if (tree.p.n > capacity) pruneToCapacity(tree, capacity, other);
  if (tree.invalid || capacity === 1) return;
  repairBranches(tree);
  if (tree.severed || tree.joins || tree.repriced || tree.version > 1) improveConnections(tree);
  // Limit each round of exact nearest-leaf queries to roughly two batches
  // of new samples to avoid a large pruning spike at full population.
  if (tree.p.n === capacity) {
    pruneToCapacity(tree, max(1, capacity - min(120, 2 * samples, Math.ceil(capacity * 0.065))), other);
  }
  for (let j = 0; j < samples && tree.p.n < capacity; j++) {
    extendTree(tree);
  }
  tree.batch = null;
  for (let j = 0; j < SEARCH.finishChecks && tree.scan < tree.pending.length; j++) {
    const node = tree.pending[tree.scan++];
    if (node.live && tree.nodes[node.id] === node) tryGoalConnection(tree, node);
  }
  if (tree.scan === tree.pending.length) {
    tree.pending.length = 0;
    tree.scan = 0;
  } else if (tree.pending.length > 2 * tree.p.capacity) {
    tree.pending = [...new Set(tree.pending.slice(tree.scan).filter(node => node.live && tree.nodes[node.id] === node))];
    tree.scan = 0;
  }
}
