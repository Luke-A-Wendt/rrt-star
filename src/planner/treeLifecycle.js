// Reset, move or reprice one search tree. Preserve checked geometry when
// only the objective changes and detach reusable branches when a root moves.

import { driveGuide } from '../driveGuide.js';
import { driveIndex } from '../driveIndex.js';
import { driveLeaves } from '../driveLeaves.js';
import { poseFree } from '../steering/vehicleSweep.js';
import { steering } from '../steering.js';
import { startPose, toTreePose, distance, DEG_TO_RAD } from './geometry.js';
import { considerTerminalEdge, tryGoalConnection, considerRoute, arrivalCost } from './routes.js';
import { insertNode, detachBranch, eraseLeaf, pruneToCapacity } from './topology.js';

const { min, max, abs, floor } = Math;
const { wrap } = steering;

function checkEndpoints(tree) {
  const from = startPose(tree);
  tree.blocked = [!poseFree(tree, from), !poseFree(tree, tree.goal)];
  // The live pose also appears as the goal in the reverse tree. Its
  // incoming curvature can be unwound, unlike a fixed endpoint constraint.
  tree.overLimit = (!tree.trip && abs(from.k) >= tree.a) ||
    (!tree.backward && abs(tree.goal.k) >= tree.a);
  tree.invalid = tree.blocked.some(Boolean) || tree.overLimit;
  if (!tree.invalid) tree.guide = driveGuide.build(tree);
}

export function refreshEndpoints(tree) {
  tree.focus = null;
  tree.repairPlan = null;
  tree.burst = 0;
  tree.swapUntil = 0;
  tree.goal = toTreePose(tree.poses[1]);
  checkEndpoints(tree);
  tree.pathStart = tree.t;
  tree.solutions = 0;
  tree.best = null;
  tree.version++;
  tree.queryVersion++;
  tree.pending = [];
  tree.scan = 0;
}

export function resetTree(tree, keepCuts = false) {
  tree.repriced = false;
  tree.recent = [];
  tree.joinAfter = -1;
  tree.repairIndex = 0;
  tree.relax = [];
  tree.walk = 0;
  const { p: pool } = tree;
  while (pool.n) {
    pool.erase(pool.n - 1);
  }
  driveIndex.reset(tree);
  driveLeaves.reset(tree);
  tree.finishIds = new Set();
  tree.gpuHits = tree.cpuHits = 0;
  tree.nodes = new Array(pool.capacity);
  tree.edges = new Array(pool.capacity);
  // Dense per-cell ID lists and exact world coordinates for radius queries.
  // A swap here never changes parent links or the independent pool order.
  tree.cells = Array.from({
    length: tree.cols * tree.rows
  }, () => []);
  tree.xs = new Float64Array(pool.capacity);
  tree.ys = new Float64Array(pool.capacity);
  tree.connected = new Int32Array(tree.cells.length);
  tree.attached = new Uint8Array(pool.capacity);
  tree.index.bytes += tree.xs.byteLength + tree.ys.byteLength + tree.connected.byteLength + tree.attached.byteLength;
  tree.live = tree.changes = tree.attempts = tree.reused = tree.joins = tree.severed = 0;
  if (!keepCuts) tree.cuts = [];
  tree.sparks = [];
  tree.protect = -1;
  tree.retry = tree.cuts.length > 0;
  refreshEndpoints(tree);
  tree.root = insertNode(tree, startPose(tree), null, null);
}

export function queueGoalChecks(tree) {
  if (tree.backward) return;
  tree.pending = [];
  tree.scan = 0;
  // Only a small disk can reconnect to a new terminal pose. A stored
  // terminal edge (including the root's long direct shot) is valid anywhere.
  for (const id of tree.finishIds) {
    const node = tree.nodes[id];
    if (node.live) considerTerminalEdge(tree, node, node.finish);
  }
  const { x, y } = tree.goal;
  const R = 8.81 * tree.stride;
  const w = tree.cellWidth;
  const x0 = max(0, floor((x - R) / w));
  const x1 = min(tree.cols - 1, floor((x + R) / w));
  const y0 = max(0, floor((y - R) / w));
  const y1 = min(tree.rows - 1, floor((y + R) / w));
  for (let j = y0; j <= y1; j++) {
    for (let i = x0; i <= x1; i++) {
      const bin = j * tree.cols + i;
      if (!tree.connected[bin]) continue;
      for (const id of tree.cells[bin]) {
        if (tree.attached[id] && (tree.xs[id] - x) ** 2 + (tree.ys[id] - y) ** 2 < R * R) tree.pending.push(tree.nodes[id]);
      }
    }
  }
  tryGoalConnection(tree, tree.root);
}

// A price edit leaves the geometry, guide, playback clock and in-flight
// spatial queries intact. Detached branches are repriced when grafted.
export function repriceTree(tree, previous = tree.best, incremental = false) {
  tree.best = null;
  tree.repriced = true;
  tree.solutions = 0;
  if (previous && !tree.invalid) {
    const start = tree.pathStart;
    considerRoute(tree, previous.edges);
    if (tree.best && previous.split !== undefined) tree.best.split = previous.split;
    tree.pathStart = start;
  }
  const stack = [tree.root];
  while (stack.length) {
    const parent = stack.pop();
    for (const id of parent.children) {
      const node = tree.nodes[id];
      const edge = tree.edges[id];
      node.cost = arrivalCost(tree, parent, edge);
      tree.p.u[tree.p.slots[id]] = node.cost;
      stack.push(node);
    }
  }
  if (!incremental) {
    queueGoalChecks(tree);
  } else if (!tree.backward && !tree.invalid) {
    // Don't restart the pending queue every frame. Keep looking for
    // improved terminal shots and a newly opened direct connection.
    for (const id of tree.finishIds) {
      const node = tree.nodes[id];
      if (node.live) considerTerminalEdge(tree, node, node.finish);
    }
    tryGoalConnection(tree, tree.root);
  }
}

export function moveTreeEndpoints(tree, reprice, other) {
  const previousRoot = tree.root;
  const from = startPose(tree);
  const previous = tree.best;
  const moved = distance(previousRoot, from) > 1e-8
    || abs(wrap(previousRoot.h - from.h)) > 1e-8
    || abs(previousRoot.k - from.k) > 1e-8
    || previousRoot.gear !== from.gear;
  const goalChanged = distance(tree.goal, tree.poses[1]) > 1e-8 || abs(wrap(tree.goal.h - tree.poses[1].h * DEG_TO_RAD)) > 1e-8;
  refreshEndpoints(tree);
  if (goalChanged) {
    for (const id of tree.finishIds) {
      tree.nodes[id].finish = null;
    }
    tree.finishIds.clear();
  }
  if (moved) {
    // Preserve the old root and all edge objects. While dragging, only a
    // transient isolated root is replaced, never an intact old branch.
    detachBranch(tree, previousRoot);
    tree.root = null;
    if (!previousRoot.children.size) eraseLeaf(tree, previousRoot);
    if (tree.p.n === tree.p.capacity) pruneToCapacity(tree, tree.p.capacity - 1, other);
    tree.protect = tree.t + 2;
    tree.root = insertNode(tree, from, null, null);
  } else if (reprice) {
    repriceTree(tree, goalChanged ? null : previous);
  } else {
    queueGoalChecks(tree);
  }
}
