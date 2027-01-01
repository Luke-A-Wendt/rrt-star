// Public RRT* entry point. The forward tree is also the shared simulation
// state. See planner/ for the individual stages of an update.

import { driveRepair } from './driveRepair.js';
import { MagicPool } from './magic-pool.js';
import { expireCuts } from './planner/cuts.js';
import { advanceTrip, needsUnwind, unwindSteering } from './planner/driving.js';
import { advanceGoal, applyEdits } from './planner/edits.js';
import { intersectsCut } from './planner/geometry.js';
import { growPair } from './planner/iteration.js';
import { resetPair, resetTrip } from './planner/pair.js';
import { applyCosts, arrivalCost, considerRoute } from './planner/routes.js';
import { straightApproach, warmStart, seedFromGrid } from './planner/seeding.js';
import { loadMap } from './planner/world.js';
import { rrtArt } from './rrtArt.js';
import { SEARCH, LIMITS, SIMULATION } from './settings.js';
import { steering } from './steering.js';

function updateMetrics(state) {
  const reverse = state.reverse;
  const connected = state.live + reverse.live;
  const total = state.p.n + reverse.p.n;
  if (state.invalid) {
    const blocked = state.blocked[0] ? 'start' : 'goal';
    state.metric = 'Blocked ' + blocked + ' · ' + total + ' nodes';
    return;
  }
  const rewires = state.changes + reverse.changes;
  state.metric = connected + ' connected · ' + (total - connected) + ' detached · ' + rewires + ' rewires';
}

// Allocate once. The two searches reuse these buffers on every frame.
function allocateTrees(state) {
  const reverse = state.reverse = {
    backward: true,
    p: new MagicPool(state.p.capacity),
    rand: state.rand,
    t: state.t,
    dt: state.dt,
    frame: state.frame
  };
  for (const tree of [state, reverse]) {
    tree.version = tree.queryVersion = 0;
    tree.nearby = [];
    tree.local = [];
    tree.probe = [];
  }
  state.queries = new Float32Array(SEARCH.gpuQueries * 4);
  state.matches = {
    nodes: [],
    scores: new Float64Array(SEARCH.leafMatches),
    n: 0
  };
  state.proposals = Array.from({ length: SEARCH.leafProposals }, () => ({
    rank: 0, a: null, b: null, sig: 0,
  }));
  state.pairs = new Uint32Array(SEARCH.nearbyProposals);
  state.gears = new Int8Array(SEARCH.nearbyProposals);
  state.ranks = new Float64Array(SEARCH.nearbyProposals);
}

function initializePlanner(state) {
  const options = state.options?.drive || {};
  loadMap(state, options.map, options);
  if (options.rolling) {
    state.a = options.a;
    state.b = options.b;
  }
  state.selected = options.selected ?? 1;
  state.edit = options.edit;
  state.tree = options.tree !== false;
  Object.assign(state, steering.defaults);
  applyCosts(state, options);
  if (options.approachLength > 0) {
    state.approach = straightApproach(state, options.approachLength);
    state.forwardStart = options.forwardStart;
  }
  allocateTrees(state);
  resetPair(state);
  if (options.rolling) warmStart(state, options);
  growPair(state, SEARCH.initialSamples);
  seedFromGrid(state);
  updateMetrics(state);
}

function stepPlanner(state, reset = false) {
  const reverse = state.reverse;
  reverse.t = state.t;
  reverse.dt = state.dt;
  reverse.frame = state.frame;
  expireCuts(state);
  expireCuts(reverse);
  const changed = applyEdits(state, reset);
  // Only this frame's executed motion contributes to the distance plots.
  if (needsUnwind(state)) {
    state.drivenSteps = unwindSteering(state);
    // Grow only from a root admissible under the new limit.
    if (needsUnwind(state)) {
      updateMetrics(state);
      return;
    }
  } else {
    state.drivenSteps = changed ? undefined : advanceTrip(state);
  }
  advanceGoal(state);
  growPair(state, state.options?.drive?.samples ?? SEARCH.samplesPerFrame);
  driveRepair.solve(state, arrivalCost, intersectsCut, considerRoute);
  seedFromGrid(state);
  updateMetrics(state);
}

export const driveTree = {
  id: 'rrt-star',
  name: 'RRT*',
  tool: 'RRT*',
  hint: 'Drag inside either circle to move it. Drag the arrow or just outside it to turn. Moving the driver restarts the trip. Swipe outside the circles to cut and regrow.',
  description: [
    'Orange rings mark the driver and goal. Each blue dot marks the path reference point and each orange triangle shows heading.',
    'Blue branches grow from the driver and the goal.',
    'Gray walls mark obstacles.',
    'The thicker blue line shows the planned route. The thinner blue line shows where the driver has been.',
    'Solid lines indicate forward travel and dashes indicate reverse.',
    'Swipe to cut branches.',
    'The driver waits if no route is clear.',
    'The final arrival starts a new maze when randomization is enabled.',
  ].join(' '),
  // Each tuple gives label, minimum, maximum, increment, initial value and unit.
  knobs: [
    ['Max curvature', 0.125, 8, 0.125, LIMITS.curvature, ' m⁻¹'],
    ['Max |dk/ds|', 0.125, 8, 0.125, LIMITS.curvatureRate, ' m⁻²'],
  ],
  start: SIMULATION.initialNodes,
  max: SIMULATION.maximumNodes,
  growOnDemand: false,
  init: initializePlanner,
  step: stepPlanner,
  draw: rrtArt,
  fire: resetTrip
};

export { routeCosts } from './planner/routes.js';
