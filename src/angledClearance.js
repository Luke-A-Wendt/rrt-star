// The broad phase indexes bounds. Here we work against the physical
// surfaces of rotated plates and convex pieces of enclosed regions.
import { wallPolygon } from './wallShape.js';
import { WALL_THICKNESS } from './settings.js';

const { abs, max, min, sqrt } = Math;
const HALF = WALL_THICKNESS / 2;
const CONTACT_EPSILON = 1e-10; // metres, including rounding at tangencies
const shapes = new WeakMap();

// A layout is immutable. Share the edge data between the plot, the two
// search trees and subsequent changes of the requested wall clearance.
function geometry(rect) {
  const cached = shapes.get(rect);
  if (cached) return cached;
  const vertices = wallPolygon(rect);
  const edges = [];
  let area = 0;
  for (let i = 0; i < vertices.length; i += 2) {
    const x = vertices[i], y = vertices[i + 1], next = (i + 2) % vertices.length;
    const dx = vertices[next] - x, dy = vertices[next + 1] - y;
    const length2 = dx * dx + dy * dy;
    if (length2 === 0) continue;
    area += x * dy - y * dx;
    edges.push({ x, y, dx, dy, length2 });
  }
  const shape = { edges, sign: area < 0 ? -1 : 1 };
  const line = rect[4].line;
  if (line) {
    const [x, y, X, Y] = line;
    const length = Math.hypot(X - x, Y - y);
    shape.plate = {
      x: (x + X) / 2, y: (y + Y) / 2, ux: (X - x) / length, uy: (Y - y) / length,
      halfLength: length / 2 + HALF,
    };
  }
  shapes.set(rect, shape);
  return shape;
}

export function paddedWall(rect, clearance) {
  const [x, y, width, height, detail] = rect;
  const pad = detail ? clearance + CONTACT_EPSILON : clearance;
  const wall = { l: x - pad, b: y - pad, r: x + width + pad, t: y + height + pad };
  if (detail) {
    wall.shape = geometry(rect);
    wall.padding = pad;
  }
  return wall;
}

// Point relative to the segment start, and vector from start to end.
export function toSegmentSquared(x, y, dx, dy, length2) {
  if (!length2) return x * x + y * y;
  const t = max(0, min(1, (x * dx + y * dy) / length2));
  const u = x - t * dx, v = y - t * dy;
  return u * u + v * v;
}

export function pointDistanceSquared(shape, x, y) {
  // Project onto the plate's local axes. Clamping both coordinates
  // accounts for square end caps as well as the long sides.
  const p = shape.plate;
  if (p) {
    const dx = x - p.x, dy = y - p.y;
    const u = max(0, abs(dx * p.ux + dy * p.uy) - p.halfLength);
    const v = max(0, abs(dy * p.ux - dx * p.uy) - HALF);
    return u * u + v * v;
  }
  let best = Infinity;
  for (const e of shape.edges) {
    const u = x - e.x, v = y - e.y;
    if ((e.dx * v - e.dy * u) * shape.sign < 0) {
      best = min(best, toSegmentSquared(u, v, e.dx, e.dy, e.length2));
    }
  }
  // A point on the inner side of every edge is in the solid.
  return best === Infinity ? 0 : best;
}

// Clip the chord against the polygon's inward half-planes. If disjoint,
// a closest pair has either a chord endpoint or a polygon vertex.
export function chordDistanceSquared(shape, x, y, X, Y) {
  const dx = X - x, dy = Y - y;
  const length2 = dx * dx + dy * dy;
  if (!length2) return pointDistanceSquared(shape, x, y);
  let enter = 0, leave = 1, best = Infinity;
  for (const e of shape.edges) {
    const u = e.x - x, v = e.y - y;
    const side = (e.dy * u - e.dx * v) * shape.sign;
    const change = (e.dx * dy - e.dy * dx) * shape.sign;
    if (change > 0) enter = max(enter, -side / change);
    else if (change < 0) leave = min(leave, -side / change);
    else if (side < 0) enter = Infinity;
    best = min(best, toSegmentSquared(u, v, dx, dy, length2));
  }
  if (enter <= leave) return 0;
  return min(best, pointDistanceSquared(shape, x, y), pointDistanceSquared(shape, X, Y));
}

// Steering costs use surplus clearance. Plots show unpadded distance.
export function surplusSquared(distance2, padding) {
  const gap = max(0, sqrt(distance2) - padding);
  return gap * gap;
}

export function wallGapSquared(rect, { x, y }) {
  if (rect[4]) return pointDistanceSquared(geometry(rect), x, y);
  const [left, bottom, width, height] = rect;
  const dx = max(left - x, 0, x - left - width);
  const dy = max(bottom - y, 0, y - bottom - height);
  return dx * dx + dy * dy;
}
