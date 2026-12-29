// Split the node budget, update each tree and attempt a connection. GPU
// requests are asynchronous. Either side can fall back to its CPU index.
import { driveRepair } from '../driveRepair.js';
import { connectTrees } from './bridges.js';
import { clamp } from './geometry.js';
import { stepTree, sampleTarget } from './growth.js';
import { pruneToCapacity } from './topology.js';

const MIN_REVERSE_SCALE = 1 / 32;
const RECOVERY_DELAY = 1.5; // seconds without a route
const RECOVERY_DURATION = 1.5;
const DRAG_SAMPLES = 2;
const EXTRA_SAMPLES = { stroke: 14, root: 26, goal: 12 };

function reverseSamplingScale(state) {
  // Compare the price of a shift and one metre in reverse with 1 m forward.
  // This biases proposals only. Both trees still score every accepted edge.
  const bias = clamp(state.forwardCost / (state.shift + state.reverseCost), MIN_REVERSE_SCALE, 1);
  const stalled = state.t - state.pathStart - RECOVERY_DELAY;
  const recovery = state.best ? 0 : clamp(stalled / RECOVERY_DURATION, 0, 1);
  return bias + (1 - bias) * recovery;
}

function receiveQueries(state, reverse) {
  const batch = state.gpu?.take(state.queryVersion);
  const split = batch?.split ?? batch?.count ?? 0;
  state.batch = reverse.batch = batch;
  state.cursor = 0;
  reverse.cursor = split;
  state.stop = split;
  reverse.stop = batch?.count ?? 0;
}

function submitQueries(state, reverse) {
  if (!state.gpu?.canSubmit || state.invalid) return;
  // Each query stores canvas x, canvas y, the gear and the owning tree.
  for (let i = 0; i < state.queries.length; i += 4) {
    const backward = i >= state.queries.length / 2;
    sampleTarget(backward ? reverse : state, state.queries, i, true);
    state.queries[i + 3] = Number(backward);
  }
  state.gpu.submit(state.p, state.queries, state.queryVersion, reverse.p);
}

function attempts(tree, samples, dragging) {
  tree.burst = driveRepair.level(tree);
  if (dragging) return DRAG_SAMPLES;
  const extra = tree.focus?.lines ? EXTRA_SAMPLES.stroke
    : tree.focus?.root ? EXTRA_SAMPLES.root : EXTRA_SAMPLES.goal;
  return samples + Math.round(tree.burst * extra);
}

export function growPair(state, samples) {
  const reverse = state.reverse;
  const total = clamp(state.target | 0, 2, state.p.capacity + reverse.p.capacity);
  const reverseBudget = Math.floor(total / 2);
  const forwardBudget = total - reverseBudget;
  state.reverseScale = reverse.reverseScale = reverseSamplingScale(state);
  receiveQueries(state, reverse);
  reverse.bound = Boolean(state.best);

  // Pause the moving root during a drag. Resume even while the pointer is
  // held down if it has stopped moving long enough to try a connection.
  const holding = state.pointer.down && state.drag && !state.drag.cut;
  const dragging = holding && state.t < state.joinAfter;
  if (dragging && state.drag.index === 0) {
    pruneToCapacity(state, forwardBudget, reverse);
  } else {
    stepTree(state, attempts(state, samples, dragging), forwardBudget, reverse);
  }
  if (dragging && state.drag.index === (state.goalIndex ?? 1)) {
    pruneToCapacity(reverse, reverseBudget, state);
  } else {
    stepTree(reverse, attempts(reverse, samples, dragging), reverseBudget, state);
  }

  state.batch = reverse.batch = null;
  if (dragging) {
    state.bridges = 0;
    state.recent.length = reverse.recent.length = 0;
    return;
  }
  connectTrees(state);
  submitQueries(state, reverse);
}
