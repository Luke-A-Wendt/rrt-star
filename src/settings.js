/**
 * Source settings for the planner. Values are read when the page loads.
 * Distances are metres, simulation time is seconds, UI timers are milliseconds.
 * Speed formulas live in steering/timing.js. The clearance penalty, solver
 * tolerances and drawing styles are local to their respective modules.
 */
export const SIMULATION = Object.freeze({
  framesPerSecond: 30,
  seed: 74271,
  initialNodes: 3000,
  minimumNodes: 1200,
  maximumNodes: 32768, // shared equally by the two trees
  playbackRate: 8, // simulated seconds per second at the first map level
  plotPlaybackFactor: 0.25, // relative to the base rate or a slower manual setting
});

// Initial checkbox values, also used by Restore defaults.
export const SWITCH_DEFAULTS = Object.freeze({
  tree: true,
  showOptimalPath: true,
  showDrivenPath: true,
  autoCourse: true,
});

export const GRID_SIZES = Object.freeze([1, 2, 4, 8, 16, 32, 64]);
// Both controls offer the same distances but store independent selections.
export const OVERVIEW_SIZES = GRID_SIZES;
export const MIN_DEFAULT_SQUARE = 2; // 1 m is available as a manual step
export const COURSE = Object.freeze({
  defaultMap: 'rooms', // preferred obstacle density before applying the overview limits
  goalsPerMaze: 16,
  minGoals: 1,
  maxGoals: 16,
  minGridSize: GRID_SIZES[0],
  maxGridSize: GRID_SIZES.at(-1),
  gridStep: 0.1, // physical fit resolution for metric courses, independent of the slider
});

// The same physical frame encloses all map sizes. The arrow's reference
// point must stay strictly farther than the minimum from every surface.
export const WALL_INSET = 0.56;
export const WALL_THICKNESS = 0.4;
export const WALL_GRID = 4; // stock grid and nominal arrow spacing in metres
const MIN_DISTANCE = 0.5;

export const LIMITS = Object.freeze({
  curvature: 0.5, // m⁻¹, slider defaults must be powers of two
  curvatureRate: 1, // m⁻²
  wallClearance: MIN_DISTANCE, // metres from the nearest wall face
  border: WALL_INSET + MIN_DISTANCE, // metres from the map edge
});

// Each speed setting is stored as a pace (seconds/metre). Only the
// slowest applicable pace counts. Shifts affect planning, not animation.
export const COSTS = Object.freeze({
  forwardCost: 0.125, // 8 m/s
  reverseCost: 4, // 0.25 m/s
  shift: 16, // seconds per gear change in the route objective
  slow: 2, // reference pace near a wall, before the inverse gap factor
  curveCost: 4, // 0.25 m/s at maximum curvature
});

export const SEARCH = Object.freeze({
  initialSamples: 72,
  samplesPerFrame: 14,
  maxBridges: 96,
  leafMatches: 8,
  leafProposals: 16,
  nearbyProposals: 5,
  gpuQueries: 28, // even count, up to 64, split between the two trees
  reverseAllowance: 2 * WALL_GRID, // m per leg before extra reverse distance affects route ranking
  reverseProbability: 0.155,
  fullDensityNodes: 6500, // shrink the neighbour radius above this count
  finishChecks: 50,
});

export const INTERACTION = Object.freeze({
  nextCourseMs: 600,
  retryCourseMs: 1000,
  noticeMs: 1800,
  focusSpan: 12, // fallback metric span for a view without a vehicle camera
  pointSpan: 4, // reference span in metres for the Point ring at full fit
  minPointSpan: 1.5,
  maxFocusSpan: 24,
  plotSpan: 10, // metres of travel shown on all three plots at every map size
  markerRadius: 48, // logical pixels
  cutRadius: 15,
  cutLifetime: 0.75, // simulation seconds
  cutRepairDelay: 0.42,
  dragRepairDelay: 0.12,
  markerInset: LIMITS.border + 0.04, // metres on every map
  positionStep: 0.1, // metres per keypress
  headingStep: 5, // degrees per keypress
});

// The base map spans whole one-metre squares. Derive both logical
// dimensions from that grid so rendering and hit testing agree.
export const BASE_WIDTH = 24;
export const BASE_HEIGHT = 34;
export const DEFAULT_PPM = 50;
export const VIEW_WIDTH = BASE_WIDTH * DEFAULT_PPM;
export const VIEW_HEIGHT = BASE_HEIGHT * DEFAULT_PPM;

// The finest line is one metre on the base map. An overview doubles its
// physical spacing with each map size. The follow camera stays in base units.
export const GRID_STEP = DEFAULT_PPM;
export const FOCUS_GRID_STEP = GRID_STEP;
