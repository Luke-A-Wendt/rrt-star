// World positions use metres and y points up. Marker headings are degrees.
// Tree headings are radians and k is signed curvature in inverse metres.

import { cutGeometry } from '../cutGeometry.js';
import { VIEW_HEIGHT } from '../settings.js';
import { steering } from '../steering.js';

const { PI, sin, cos, hypot, min, max, abs, floor } = Math;
const { wrap } = steering;
export const DEG_TO_RAD = PI / 180;
export const clamp = (value, low, high) => min(high, max(low, value));
export const distance = (from, to) => hypot(from.x - to.x, from.y - to.y);
export const startPose = tree => tree.trip?.pose ?? toTreePose(tree.poses[0]);

export function samePose(first, second) {
  return distance(first, second) < 1e-8 && abs(wrap((first.h - second.h) * DEG_TO_RAD)) < 1e-8;
}

export function toTreePose(pose) {
  const heading = pose.h * DEG_TO_RAD;
  return {
    x: pose.x, y: pose.y, h: heading,
    k: pose.k ?? 0, gear: pose.gear ?? 0,
    hx: cos(heading), hy: sin(heading),
  };
}

export function cellIndex(tree, x, y) {
  const column = clamp(floor(x / tree.cellWidth), 0, tree.cols - 1);
  const row = clamp(floor(y / tree.cellWidth), 0, tree.rows - 1);
  return column + tree.cols * row;
}

export function intersectsCut(tree, edge) {
  for (const line of tree.cuts) {
    if (cutGeometry.hit(edge, line, line.radius)) return true;
  }
  return false;
}

// Reversing a signed arc preserves h and k at the physical poses. Reparameterize
// h(t) as h(1-t) and negate sigma. This also preserves the strict k and u bounds.
export function reverseEdge(tree, edge) {
  const { a, b, c, d, path } = edge;
  const points = new Float64Array(path.length);
  for (let i = 0; i < points.length; i += 2) {
    points[i] = path[path.length - i - 2];
    points[i + 1] = path[path.length - i - 1];
  }
  return {
    ...edge,
    path: points,
    wallPeaks: edge.wallPeaks.slice().reverse(),
    x: path[0] / tree.ppm,
    y: (VIEW_HEIGHT - path[1]) / tree.ppm,
    sig: -edge.sig,
    h: edge.endH,
    a: -(a + 2 * b + 3 * c + 4 * d),
    b: b + 3 * c + 6 * d,
    c: -c - 4 * d,
    endH: wrap(edge.h),
    endK: steering.curvature(edge, 0)
  };
}

// Reverse-tree edges must also leave their local coordinate frame. Cache both directions.
export function toTravelEdge(tree, edge) {
  let converted = tree.convert.get(edge);
  if (!converted) {
    converted = reverseEdge(tree, edge);
    converted.sig = edge.sig;
    converted.h = wrap(edge.endH + PI);
    converted.endH = wrap(edge.h + PI);
    converted.endK = -steering.curvature(edge, 0);
    tree.convert.set(edge, converted);
    tree.convert.set(converted, edge);
  }
  return converted;
}
