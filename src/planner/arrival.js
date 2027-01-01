// Every route must reach the requested position and heading with k = 0.
// On articulated models the front wheels also depend on dk/ds.
import { needsSettledRate } from '../vehicles.js';
import { VIEW_HEIGHT } from '../settings.js';
import { steering, traceArrivalBackwards } from '../steering.js';
import { distance, intersectsCut, reverseEdge, startPose } from './geometry.js';

export const KNOT_TOLERANCE = 0.00015; // m, shared with playback
const HEADING_TOLERANCE = 1e-7; // rad
const CURVATURE_TOLERANCE = 1e-8; // m⁻¹
const RATE_TOLERANCE = 1e-7; // m⁻²
const MAX_TAPER = 0.45; // m
const { abs, min } = Math;
const { curvature, rate, wrap } = steering;

export const straight = k => abs(k) <= CURVATURE_TOLERANCE;

function atGoal(pose, goal) {
  return !!goal && distance(pose, goal) <= KNOT_TOLERANCE &&
    abs(wrap(pose.h - goal.h)) <= HEADING_TOLERANCE && straight(pose.k);
}

function settledWheels(vehicle, endRate) {
  return !needsSettledRate(vehicle) || abs(endRate) <= RATE_TOLERANCE;
}

// A zero-length plan has no final edge. Check the driver's existing state
// so placing the target on a turning vehicle cannot end a leg early.
export function driverAtGoal(state) {
  return atGoal(startPose(state), state.goal) &&
    settledWheels(state.vehicle, state.trip?.rate ?? 0);
}

function endsStraight(edge, goal) {
  return straight(curvature(edge, 1)) &&
    atGoal({x: edge.x, y: edge.y, h: edge.endH, k: edge.endK}, goal);
}

export function validArrival(state, edge) {
  return endsStraight(edge, state.goal) && settledWheels(state.vehicle, rate(edge, 1));
}

// Work from the goal back to a splice, then solve the original departure
// to that splice. Both pieces use the ordinary extrema and swept-body tests.
// Adjust the entry rate until the two curvature derivatives agree too.
function fitTaper(state, from, sig, length, entryRate) {
  let previousRate, previousError;
  for (let i = 0; i < 6; i++) {
    const back = traceArrivalBackwards(state, state.goal, sig, length, entryRate);
    if (!back) return null;
    const join = {x: back.x, y: back.y, h: back.endH, k: back.endK};
    const prefix = steering.connect(state, from, join, sig);
    if (!prefix) return null;
    const error = rate(prefix, 1) - entryRate;
    if (abs(error) <= RATE_TOLERANCE) {
      const taper = reverseEdge(state, back);
      if (intersectsCut(state, prefix) || intersectsCut(state, taper)) return null;
      return [prefix, taper];
    }
    // One fixed-point step supplies the second sample for the secant method.
    const next = i && abs(error - previousError) > 1e-12
      ? entryRate - error * (entryRate - previousRate) / (error - previousError)
      : entryRate + error;
    previousRate = entryRate;
    previousError = error;
    entryRate = next;
  }
  return null;
}

// Called before scoring direct shots, tree joins and reused routes. Modify
// only the candidate list, never the edges shared by live search branches.
export function prepareArrival(state, route) {
  const last = route.at(-1);
  if (!last) return driverAtGoal(state);
  if (!endsStraight(last, state.goal)) return false;
  const endRate = rate(last, 1);
  if (settledWheels(state.vehicle, endRate)) return true;
  const from = {
    x: last.path[0] / state.ppm, y: (VIEW_HEIGHT - last.path[1]) / state.ppm,
    h: last.h, k: curvature(last, 0),
  };
  // In tight turns reduce the amount of the original arc being reshaped.
  let length = min(MAX_TAPER, 0.1 * last.length);
  for (let i = 0; i < 6 && length > 1e-6; i++, length /= 4) {
    const finish = fitTaper(state, from, last.sig, length, endRate);
    if (!finish || !validArrival(state, finish[1])) continue;
    route.splice(-1, 1, ...finish);
    return true;
  }
  return false;
}
