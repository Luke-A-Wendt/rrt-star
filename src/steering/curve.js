// An edge stores a quartic heading h(t) = h + a*t + b*t² + c*t³ + d*t⁴.
// t ∈ [0, 1] is the fraction of the edge already travelled. Its signed
// arc length is sig * length * t, with gear sig = +1 forward or -1 reverse.
// The planner's state.a and state.b are physical limits, distinct from the
// polynomial coefficients edge.a and edge.b.
import { COSTS } from '../settings.js';

const { PI, abs, floor, max, sqrt } = Math;

export const defaults = COSTS;

const QUARTIC_EPSILON = 1e-13;
export const BUDGET_EPSILON = 1e-7;

export function signCost(gear, costs = defaults) {
  return gear === 1
    ? costs.forwardCost ?? defaults.forwardCost
    : costs.reverseCost ?? defaults.reverseCost;
}

export function price(previousGear, gear, weightedLength, shift, costs = defaults) {
  const changing = previousGear && previousGear !== gear;
  return weightedLength * signCost(gear, costs) + (changing ? shift ?? costs.shift ?? defaults.shift : 0);
}

export function wrap(angle) {
  return angle - 2 * PI * floor((angle + PI) / (2 * PI));
}

export function heading(edge, t) {
  return edge.h + t * (edge.a + t * (edge.b + t * (edge.c + t * edge.d)));
}

// First derivative with respect to signed distance, in m⁻¹.
export function curvature(edge, t) {
  return (edge.a + t * (2 * edge.b + t * (3 * edge.c + 4 * edge.d * t))) / (edge.sig * edge.length);
}

// Second derivative, in m⁻². Squaring the signed length removes the sign.
export function rate(edge, t) {
  return (2 * edge.b + t * (6 * edge.c + 12 * edge.d * t)) / (edge.length * edge.length);
}

// A cubic curvature has up to two stationary points between samples.
export function curvatureExtrema({ b, c, d }, visit) {
  if (Math.abs(d) < QUARTIC_EPSILON) {
    if (c) visit(-b / (3 * c));
    return;
  }
  // Solve 12*d*t² + 6*c*t + 2*b = 0. Use the larger numerator
  // first and recover the other root via the product to avoid cancellation.
  const discriminant = 9 * c * c - 24 * d * b;
  if (discriminant >= 0) {
    const numerator = -3 * c - (c >= 0 ? 1 : -1) * sqrt(discriminant);
    visit(numerator / (12 * d));
    if (numerator) visit(2 * b / numerator);
  }
}

export function bounds(edge) {
  let peakK = max(abs(curvature(edge, 0)), abs(curvature(edge, 1)));
  let peakU = max(abs(rate(edge, 0)), abs(rate(edge, 1)));
  curvatureExtrema(edge, t => {
    if (t > 0 && t < 1) peakK = max(peakK, abs(curvature(edge, t)));
  });
  // The quadratic rate has at most one interior peak. It is a hard
  // feasibility constraint, independent of the curvature speed cap.
  if (abs(edge.d) >= QUARTIC_EPSILON) {
    const t = -edge.c / (4 * edge.d);
    if (t > 0 && t < 1) peakU = max(peakU, abs(rate(edge, t)));
  }
  edge.peakK = peakK;
  edge.peakU = peakU;
  return edge;
}

// Four-point Gauss–Legendre on [0,1] integrates the squared cubic
// curvature exactly, giving a lower bound for time-based pruning.
const POINTS = [0.06943184420297371, 0.33000947820757187, 0.6699905217924281, 0.9305681557970262];
const WEIGHTS = [0.17392742256872693, 0.32607257743127307, 0.32607257743127307, 0.17392742256872693];

export function curveExposure(state, edge) {
  let curve = 0;
  for (let i = 0; i < POINTS.length; i++) {
    const k = curvature(edge, POINTS[i]) / state.a;
    curve += WEIGHTS[i] * k * k;
  }
  return edge.length * curve;
}
