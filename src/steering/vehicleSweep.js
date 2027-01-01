// A single physical footprint is used by placement, search, playback and
// the plots. A goal-tree pose is expressed in a frame facing the other way.
import { LIMITS } from '../settings.js';
import { bodyRadius, curvatureReach, hasBody, createFootprint, vehicleBoxes } from '../vehicles.js';
import { bodyClearance } from './bodyClearance.js';
import { free, GAUSS_OFFSET, wallPenalty } from './clearance.js';
import { curvature, heading } from './curve.js';

const { cos, sin, min } = Math;
const MAX_DEPTH = 8;
export const KNOT_BUFFER = 0.00016; // includes final knot projection and quadrature roundoff

// No footprints escape from vehicleClearance. Reuse their storage across
// millions of synchronous queries in this worker.
const bodies = Object.create(null);

export function vehicleClearance(state, x, y, h, k = 0) {
  if (state.backward) {
    h += Math.PI;
    k = -k;
  }
  const kind = state.vehicle;
  const boxes = bodies[kind] ??= createFootprint(kind);
  return bodyClearance(state, vehicleBoxes(kind, x, y, h, k, boxes));
}

export function poseFree(state, { x, y, h, k }) {
  if (!hasBody(state)) return free(state, x, y);
  return vehicleClearance(state, x, y, h, k) > (state.clearance ?? LIMITS.wallClearance) + KNOT_BUFFER;
}

// Upper bound on the motion of any material point per metre of travel.
// Chassis rotation contributes R |k|. Exposed wheel steering and moving
// links contribute a further F |dk/ds|. R and F cover the entire footprint.
export function motionBound(kind, { peakK, peakU }) {
  return 1 + bodyRadius(kind) * peakK + curvatureReach(kind) * peakU;
}

export class VehicleSweep {
  constructor(state, edge, count, x, y) {
    this.state = state;
    this.edge = edge;
    this.count = count;
    this.required = state.clearance ?? LIMITS.wallClearance;
    this.motion = motionBound(state.vehicle, edge);
    this.previous = this.gap(x, y, 0);
  }

  gap(x, y, t) {
    return vehicleClearance(this.state, x, y, heading(this.edge, t), curvature(this.edge, t)) - this.required;
  }

  // Distance to a fixed obstacle changes by at most the footprint motion.
  // Intersect the two endpoint bounds and subdivide only if uncertain.
  // Evaluate the actual bend at the midpoint, not a linearly blended pose.
  lowerBound(x, y, a, b, left, right, depth) {
    const ds = (b - a) * this.edge.length;
    const lower = min(left, right, (left + right - this.motion * ds) / 2);
    if (lower > KNOT_BUFFER || depth === MAX_DEPTH) return lower;
    const quarter = a + (b - a) / 4;
    const offset = GAUSS_OFFSET * (b - a) / 2;
    const h1 = heading(this.edge, quarter - offset);
    const h2 = heading(this.edge, quarter + offset);
    const step = this.edge.sig * ds / 4;
    const mx = x + step * (cos(h1) + cos(h2));
    const my = y + step * (sin(h1) + sin(h2));
    const mid = (a + b) / 2;
    const gap = this.gap(mx, my, mid);
    if (!(gap > KNOT_BUFFER)) return -1;
    const first = this.lowerBound(x, y, a, mid, left, gap, depth + 1);
    if (!(first > KNOT_BUFFER)) return -1;
    return min(first, this.lowerBound(mx, my, mid, b, gap, right, depth + 1));
  }

  chordCost(x, y, nextX, nextY, peaks, index) {
    const a = index / this.count, b = (index + 1) / this.count;
    const left = this.previous, right = this.gap(nextX, nextY, b);
    if (!(left > KNOT_BUFFER && right > KNOT_BUFFER)) return -1;
    const lower = this.lowerBound(x, y, a, b, left, right, 0);
    if (!(lower > KNOT_BUFFER)) return -1;
    this.previous = right;
    peaks[index] = wallPenalty(lower);
    return wallPenalty(left) + wallPenalty(right);
  }
}
