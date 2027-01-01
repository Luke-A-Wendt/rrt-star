// The moving limits are speeds. Using the reciprocal (seconds per
// metre) avoids division by zero on straight lines and lets us integrate
// travel time directly. The greatest pace is the lowest permitted speed.
import { hasBody } from '../vehicles.js';
import { defaults, signCost, curvature, rate, heading, interiorExtrema } from './curve.js';
import { proximity, wallPenalty } from './clearance.js';
import { vehicleClearance } from './vehicleSweep.js';
import { motorInterval, motorPace, motorProfile } from './motor.js';
import { LIMITS } from '../settings.js';

const { max, floor } = Math;
const timings = new WeakMap();

function steeringPace(edge, t, curveFactor, rateFactor) {
  const k = curvature(edge, t);
  const u = rate(edge, t);
  return max(curveFactor * k * k, rateFactor * u * u);
}

export function speedAt(state, edge, t, x, y) {
  const curve = (state.curveCost ?? defaults.curveCost) / (state.a * state.a);
  const change = (state.rateCost ?? defaults.rateCost) / (state.b * state.b);
  const penalty = hasBody(state)
    ? wallPenalty(vehicleClearance(state, x, y, heading(edge, t), curvature(edge, t)) - (state.clearance ?? LIMITS.wallClearance))
    : proximity(state, x, y);
  const wall = (state.slow ?? defaults.slow) * penalty;
  const motor = motorProfile(state.vehicle);
  const drive = motor ? motorPace(motor, curvature(edge,t), rate(edge,t)) : 0;
  return 1 / max(signCost(edge.sig, state), steeringPace(edge, t, curve, change), wall, drive);
}

// Each chord covers an equal arc length. Hold the most restrictive pace
// over that short interval, including interior extrema of both polynomials.
// The planner and the moving arrow consume the same interval durations.
export function edgeTiming(state, edge) {
  const gear = signCost(edge.sig, state);
  const curve = (state.curveCost ?? defaults.curveCost) / (state.a * state.a);
  const change = (state.rateCost ?? defaults.rateCost) / (state.b * state.b);
  const wall = state.slow ?? defaults.slow;
  const peaks = edge.wallPeaks;
  const motor = motorProfile(state.vehicle);
  const cached = timings.get(edge);
  if (cached && cached.motor === motor && cached.gear === gear && cached.curve === curve && cached.change === change &&
      cached.wall === wall && cached.peaks === peaks) return cached;

  const count = peaks.length;
  const ds = edge.length / count;
  const seconds = new Float64Array(count);
  let before = steeringPace(edge, 0, curve, change);
  for (let i = 0; i < count; i++) {
    const after = steeringPace(edge, (i + 1) / count, curve, change);
    const drive = motor ? motorInterval(motor, edge, i / count, (i + 1) / count) : 0;
    seconds[i] = ds * max(gear, wall * peaks[i], before, after, drive);
    before = after;
  }
  interiorExtrema(edge, t => {
    if (t <= 0 || t >= 1) return;
    const i = floor(t * count);
    seconds[i] = max(seconds[i], ds * steeringPace(edge, t, curve, change));
  });
  // Sum only the extra duration above the exact gear-only lower bound.
  // This avoids rounding a straight shot just below its own length budget.
  let time = edge.length * gear;
  const floorTime = ds * gear;
  for (let i = 0; i < count; i++) time += seconds[i] - floorTime;
  const result = { time, seconds, gear, curve, change, wall, peaks, motor };
  timings.set(edge, result);
  return result;
}

export function edgeCost(state, previousGear, edge) {
  const shift = previousGear && previousGear !== edge.sig ? state.shift ?? defaults.shift : 0;
  return edgeTiming(state, edge).time + shift;
}
