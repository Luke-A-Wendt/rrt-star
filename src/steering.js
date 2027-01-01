// Steering API for the search trees, route playback and map checks.
// Poses use metres and counterclockwise radians. Only edge.path uses
// logical pixels, with y increasing downwards from the top of the map.
import { hasBody } from './vehicles.js';
import { DEFAULT_PPM, VIEW_HEIGHT } from './settings.js';
import {
  bounds, curvature, defaults, heading, price, rate, signCost,
  turnExposure, wrap, BUDGET_EPSILON,
} from './steering/curve.js';
import {
  chordCost, clear, free, indexWalls, proximity, roomBounds, unindexedChordCost,
  GAUSS_OFFSET, LOCAL_REACH,
} from './steering/clearance.js';
import { edgeCost, edgeTiming, speedAt } from './steering/timing.js';
import { VehicleSweep } from './steering/vehicleSweep.js';
import { solveConnection } from './steering/connection.js';

const { abs, ceil, cos, hypot, max, sin } = Math;

// Distances in metres. Both step sizes must fit the wall index allowance.
const FORWARD_STEP = 0.11;
const REVERSE_STEP = 0.045;
const TRACE_MARGIN = 0.000005;
const RECHECK_MARGIN = 0.000025;
const PIXEL_TOLERANCE = 0.0001;
const POSITION_TOLERANCE = 2e-5;
const JOIN_TOLERANCE = 1e-7; // heading (rad) and curvature (m⁻¹)
const LIMIT_BUFFER = 1e-10; // relative, to enforce strict inequalities

export function withinCurvature(k, limit) {
  return abs(k) < limit * (1 - LIMIT_BUFFER);
}

export function withinSteeringLimits(state, edge) {
  // A finite curvature bound excludes changing heading at zero distance.
  return edge.length > 0 && Number.isFinite(edge.length) &&
    withinCurvature(edge.peakK, state.a) && edge.peakU < state.b * (1 - LIMIT_BUFFER);
}

// Each way of proposing an edge goes through the same trace routine.
// Failure returns null, including a failed numerical solve.
function connect(state, from, to, sig, limit = Infinity, weightedBudget = Infinity) {
  const edge = solveConnection(state, from, to, sig, limit, weightedBudget);
  return edge && trace(state, from, edge, to, weightedBudget);
}

// A constant rate of curvature gives a quadratic heading in either gear.
function extend(state, from, sig, length, endCurvature) {
  const half = 0.5 * sig * length;
  return trace(state, from, {
    sig, length, h: from.h,
    a: 2 * half * from.k, b: half * (endCurvature - from.k), c: 0, d: 0,
  });
}

// Integrate a terminal steering release in reverse travel order. From the
// goal the curvature grows quadratically, so both k and dk/ds start at zero.
// Reversing this edge gives k(t) = -sig * length * entryRate * (1-t)² / 2.
export function traceArrivalBackwards(state, goal, sig, length, entryRate) {
  return trace(state, goal, {
    sig: -sig, length, h: goal.h,
    a: 0, b: 0, c: length * length * entryRate / 6, d: 0,
  });
}

// Restrict the polynomial to [lo, hi] by substituting lo + t * (hi - lo).
// Integrate from the real pose to keep the driver's path continuous.
function portion(state, from, edge, lo, hi) {
  if (!(lo >= 0 && lo < hi && hi <= 1)) return null;
  const span = hi - lo;
  const length = span * edge.length;
  const h = heading(edge, lo);
  const k = curvature(edge, lo);
  if (abs(wrap(from.h - h)) > JOIN_TOLERANCE || abs(from.k - k) > JOIN_TOLERANCE) return null;
  return trace(state, from, {
    sig: edge.sig, length, h,
    a: edge.sig * length * k,
    b: span * span * (edge.b + lo * (3 * edge.c + 6 * lo * edge.d)),
    c: span ** 3 * (edge.c + 4 * lo * edge.d),
    d: span ** 4 * edge.d,
  });
}

function trace(state, from, edge, to, budget = Infinity) {
  if (!(edge.length > 0 && Number.isFinite(edge.length) && abs(edge.sig) === 1)) return null;
  bounds(edge);
  if (!withinSteeringLimits(state, edge)) return null;

  // Each individual integral is a lower bound on the integral of
  // the maximum. Never prune with a sum of simultaneous restrictions.
  if (Number.isFinite(budget)) {
    turnExposure(state, edge);
    const lower = max(edge.length,
      (state.curveCost ?? defaults.curveCost) * edge.curveExposure / signCost(edge.sig, state),
      (state.rateCost ?? defaults.rateCost) * edge.rateExposure / signCost(edge.sig, state));
    if (lower > budget + BUDGET_EPSILON) return null;
  }
  const result = integrate(state, from, edge, to, budget);
  if (result && Number.isFinite(budget) &&
      edgeTiming(state, edge).time / signCost(edge.sig, state) > budget + BUDGET_EPSILON) return null;
  return result;
}

// Over an arc of length ds the deviation from a straight chord is at
// most peakK * ds² / 8. Inflate each collision check by this amount.
function integrate(state, from, edge, to, budget) {
  const nominalStep = edge.sig < 0 ? REVERSE_STEP : FORWARD_STEP;
  // Keep the two-point integration accurate on very sharp vehicle arcs.
  const maxStep = hasBody(state) ? Math.min(nominalStep, 0.12 / edge.peakK) : nominalStep;
  const count = max(2, ceil(edge.length / maxStep));
  const ds = edge.sig * edge.length / count;
  const margin = edge.peakK * ds * ds / 8 + TRACE_MARGIN;
  const ppm = state.ppm ?? DEFAULT_PPM;
  const frame = state.limits || roomBounds;
  const grid = state.wallIndex?.walls === state.walls && margin <= LOCAL_REACH ? state.wallIndex : null;
  let x = from.x, y = from.y, exposure = 0;

  // Wall edits reuse these exact chords, including near grazing contacts.
  const path = new Float64Array(2 * count + 2);
  const peaks = new Float64Array(count);
  const deviation = edge.peakK ? margin : 0;
  path[0] = x * ppm;
  path[1] = VIEW_HEIGHT - ppm * y;
  const sweep = hasBody(state) ? new VehicleSweep(state, edge, count, x, y) : null;
  const offset = GAUSS_OFFSET / count;
  for (let i = 0; i < count; i++) {
    const midpoint = (i + 0.5) / count;
    const angleA = heading(edge, midpoint - offset);
    const angleB = heading(edge, midpoint + offset);
    const nextX = x + 0.5 * ds * (cos(angleA) + cos(angleB));
    const nextY = y + 0.5 * ds * (sin(angleA) + sin(angleB));
    const cost = sweep ? sweep.chordCost(x, y, nextX, nextY, peaks, i) : grid
      ? chordCost(grid, frame, x, y, nextX, nextY, margin, peaks, i, deviation)
      : unindexedChordCost(state, x, y, nextX, nextY, margin, peaks, i, deviation);
    if (cost < 0) return null;
    exposure += cost;
    x = nextX;
    y = nextY;
    path[i * 2 + 2] = x * ppm;
    path[i * 2 + 3] = VIEW_HEIGHT - y * ppm;
  }
  if (to && hypot(x - to.x, y - to.y) > POSITION_TOLERANCE) return null;
  if (!Number.isFinite(budget)) turnExposure(state, edge);

  // Integrate exposure against unsigned distance so it survives reversal.
  edge.wallPeaks = peaks;
  edge.path = path;
  edge.x = x;
  edge.y = y;
  edge.exposure = exposure * edge.length / (2 * count);
  edge.endH = wrap(heading(edge, 1));
  edge.endK = curvature(edge, 1);
  return edge;
}

// After a wall edit replay the saved chords. A reversed edge's current
// gear cannot tell us the original step size. Cover terminal error and
// pixel conversion in the margin, and update only the wall exposure.
function recheck(state, edge) {
  const { path } = edge;
  const count = path.length / 2 - 1;
  const ds = edge.length / count;
  const ppm = state.ppm;
  const margin = edge.peakK * ds * ds / 8 + RECHECK_MARGIN + PIXEL_TOLERANCE / ppm;
  const peaks = new Float64Array(count);
  const deviation = edge.peakK ? edge.peakK * ds * ds / 8 + TRACE_MARGIN : 0;
  let x = path[0] / ppm, y = (VIEW_HEIGHT - path[1]) / ppm, exposure = 0;
  const sweep = hasBody(state) ? new VehicleSweep(state, edge, count, x, y) : null;
  for (let i = 2; i < path.length; i += 2) {
    const nextX = path[i] / ppm;
    const nextY = (VIEW_HEIGHT - path[i + 1]) / ppm;
    const cost = sweep ? sweep.chordCost(x, y, nextX, nextY, peaks, i / 2 - 1)
      : chordCost(state.wallIndex, state.limits, x, y, nextX, nextY, margin, peaks, i / 2 - 1, deviation);
    if (cost < 0) return null;
    exposure += cost;
    x = nextX;
    y = nextY;
  }
  edge.wallPeaks = peaks;
  edge.exposure = exposure * 0.5 * ds;
  return edge;
}

export const steering = {
  defaults, edgeCost, edgeTiming, indexWalls, recheck, wrap, price, signCost, speedAt, free,
  proximity, clear, bounds, heading, curvature, rate, connect, extend, portion,
};
