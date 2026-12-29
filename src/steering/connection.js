// Shoot a curve from one prescribed (x, y, heading, curvature) to another.
// The heading polynomial fits both endpoint headings and slopes by design.
// Newton's method solves the two remaining position constraints in a local
// frame whose x-axis follows the chord. A failed solve rejects this neighbor.
import { BUDGET_EPSILON, defaults, signCost, wrap } from './curve.js';

const { abs, atan2, cos, hypot, max, min, sin, sqrt } = Math;

const MIN_DISTANCE = 0.00001; // m
const MAX_HEADING_OFFSET = 2.05; // radians from chord direction
const MIN_TRIAL_RATIO = 0.96; // allow temporary undershoot in Newton steps
const MAX_LENGTH_RATIO = 2.8; // relative to the direct distance
const MAX_BEND = 3.3; // radians
const ITERATIONS = 8;
const RESIDUAL_TOLERANCE = 1e-8; // m
const MIN_DETERMINANT = 1e-7;

// Twelve-point Gauss–Legendre rule. Mirror the positive half of the rule
// onto [0,1], keeping symmetric pairs adjacent in the accumulation order.
const HALF_RULE = [
  [0.1252334085114689, 0.2491470458134028],
  [0.3678314989981802, 0.2334925365383548],
  [0.5873179542866175, 0.2031674267230659],
  [0.7699026741943047, 0.1600783285433462],
  [0.9041172563704749, 0.1069393259953184],
  [0.9815606342467192, 0.04717533638651183],
];

// Precompute the cubic Hermite basis and an extra bend term. The bend
// equals one at the midpoint and has zero value and slope at both ends.
const samples = [];
for (const [x, weight] of HALF_RULE) {
  for (const t of [(1 - x) / 2, (1 + x) / 2]) {
    samples.push({
      weight: weight / 2,
      turn: t * t * (3 - 2 * t),
      startSlope: t * (1 - t) * (1 - t),
      endSlope: -t * t * (1 - t),
      bend: 16 * t * t * (1 - t) * (1 - t),
    });
  }
}

// A path must take at least L / gearSpeed seconds,
// and at least A/L from each steering limit (Jensen’s inequality).
// In equivalent metres, minimize max(L, A/L) over feasible lengths.
function lowerBound(state, sig, turn, deltaK, distance, envelope) {
  const A = max((state.curveCost ?? defaults.curveCost) * (turn / state.a) ** 2,
                (state.rateCost ?? defaults.rateCost) * (deltaK / state.b) ** 2)
            / signCost(sig, state);
  const optimum = max(distance, min(envelope, sqrt(A)));
  return max(optimum, A / optimum);
}

export function solveConnection(state, from, to, sig, limit, budget) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = hypot(dx, dy);
  if (distance < MIN_DISTANCE || distance > limit + BUDGET_EPSILON) return null;

  const direction = atan2(sig * dy, sig * dx);
  const start = wrap(from.h - direction);
  const end = wrap(to.h - direction);
  if (abs(start) > MAX_HEADING_OFFSET || abs(end) > MAX_HEADING_OFFSET) return null;

  const turn = end - start;
  const deltaK = from.k - to.k;
  const envelope = min(limit, distance * MAX_LENGTH_RATIO);
  if (abs(turn) > state.a * envelope || abs(deltaK) > state.b * envelope) return null;
  if (Number.isFinite(budget) &&
      lowerBound(state, sig, turn, deltaK, distance, envelope) > budget + BUDGET_EPSILON) return null;

  return shoot(from, to, sig, limit, distance, start, end, turn);
}

function shoot(from, to, sig, limit, distance, start, end, turn) {
  // Seed the length from endpoint misalignment. Choose a bend to cancel
  // the mean lateral heading of the cubic interpolant.
  let length = distance * (1 + 0.12 * (start * start + end * end));
  let bend = -(0.5 * (start + end) + sig * length * (from.k - to.k) / 12) * 1.875;

  for (let iteration = 0; iteration < ITERATIONS; iteration++) {
    if (!(length >= distance * MIN_TRIAL_RATIO &&
          length <= distance * MAX_LENGTH_RATIO && abs(bend) < MAX_BEND)) return null;

    // Integrate the unit tangent, and both partial derivatives, together.
    // Keep the six accumulators local to avoid allocations per iteration.
    let x = 0, y = 0;
    let xLength = 0, yLength = 0, xBend = 0, yBend = 0;
    for (let j = 0; j < samples.length; j++) {
      const sample = samples[j];
      const slope = sig * (sample.startSlope * from.k + sample.endSlope * to.k);
      const angle = start + turn * sample.turn + length * slope + bend * sample.bend;
      const cosine = sample.weight * cos(angle);
      const sine = sample.weight * sin(angle);
      x += cosine;
      y += sine;
      xLength -= sine * slope;
      yLength += cosine * slope;
      xBend -= sine * sample.bend;
      yBend += cosine * sample.bend;
    }

    const errorX = length * x - distance;
    const errorY = length * y;
    if (abs(errorX) + abs(errorY) < RESIDUAL_TOLERANCE) {
      if (length > limit + BUDGET_EPSILON) return null;
      const startSlope = sig * length * from.k;
      const endSlope = sig * length * to.k;
      return {
        sig, length, h: from.h,
        a: startSlope,
        b: 3 * turn - 2 * startSlope - endSlope + 16 * bend,
        c: -2 * turn + startSlope + endSlope - 32 * bend,
        d: 16 * bend,
      };
    }

    // Solve J * correction = error. Columns correspond to length and bend.
    const xx = x + length * xLength, yx = y + length * yLength;
    const xy = length * xBend, yy = length * yBend;
    const det = xx * yy - xy * yx;
    if (abs(det) < MIN_DETERMINANT) return null;
    length -= (errorX * yy - errorY * xy) / det;
    bend -= (xx * errorY - yx * errorX) / det;
  }
  return null;
}
