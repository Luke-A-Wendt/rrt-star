// The moving limits are speeds. Using the reciprocal (seconds per
// metre) avoids division by zero on straight lines and lets us integrate
// travel time directly. The greatest pace is the lowest permitted speed.
import { hasBody } from '../vehicles.js';
import { defaults, signCost, curvature, rate, heading, curvatureExtrema } from './curve.js';
import { proximity, wallPenalty } from './clearance.js';
import { vehicleClearance } from './vehicleSweep.js';
import { motorInterval, motorPace, motorProfile } from './motor.js';
import { LIMITS } from '../settings.js';

const { max, floor } = Math;
const timings = new WeakMap();

function curvePace(edge, t, factor) {
  const k = curvature(edge, t);
  return factor * k * k;
}

export function speedAt(state, edge, t, x, y) {
  const curve = (state.curveCost ?? defaults.curveCost) / (state.a * state.a);
  const k = curvature(edge, t);
  const penalty = hasBody(state)
    ? wallPenalty(vehicleClearance(state, x, y, heading(edge, t), k) - (state.clearance ?? LIMITS.wallClearance))
    : proximity(state, x, y);
  const wall = (state.slow ?? defaults.slow) * penalty;
  const motor = motorProfile(state.vehicle);
  const drive = motor ? motorPace(motor, k, rate(edge,t)) : 0;
  return 1 / max(signCost(edge.sig, state), curve * k * k, wall, drive);
}

// Each chord covers an equal arc length. Hold the most restrictive pace
// over that short interval, including interior curvature extrema.
// The planner and the moving arrow consume the same interval durations.
export function edgeTiming(state, edge) {
  const gear = signCost(edge.sig, state);
  const curve = (state.curveCost ?? defaults.curveCost) / (state.a * state.a);
  const wall = state.slow ?? defaults.slow;
  const peaks = edge.wallPeaks;
  const motor = motorProfile(state.vehicle);
  const cached = timings.get(edge);
  if (cached && cached.motor === motor && cached.gear === gear && cached.curve === curve &&
      cached.wall === wall && cached.peaks === peaks) return cached;

  const count = peaks.length;
  const ds = edge.length / count;
  const seconds = new Float64Array(count);
  let before = curvePace(edge, 0, curve);
  for (let i = 0; i < count; i++) {
    const after = curvePace(edge, (i + 1) / count, curve);
    const drive = motor ? motorInterval(motor, edge, i / count, (i + 1) / count) : 0;
    seconds[i] = ds * max(gear, wall * peaks[i], before, after, drive);
    before = after;
  }
  curvatureExtrema(edge, t => {
    if (t <= 0 || t >= 1) return;
    const i = floor(t * count);
    seconds[i] = max(seconds[i], ds * curvePace(edge, t, curve));
  });
  // Sum only the extra duration above the exact gear-only lower bound.
  // This avoids rounding a straight shot just below its own length budget.
  let time = edge.length * gear;
  const floorTime = ds * gear;
  for (let i = 0; i < count; i++) time += seconds[i] - floorTime;
  const result = { time, seconds, gear, curve, wall, peaks, motor };
  timings.set(edge, result);
  return result;
}

export function edgeCost(state, previousGear, edge) {
  const shift = previousGear && previousGear !== edge.sig ? state.shift ?? defaults.shift : 0;
  return edgeTiming(state, edge).time + shift;
}
