// Narrow-phase distance tests between a screen-space stroke and a sampled arc.

// Steering paths are immutable. A rewire supplies a new path, so the old
// bounds can be collected along with the path, independent of pool IDs.
const boundsByPath = new WeakMap();

function box(edge) {
  const p = edge.path;
  let rect = boundsByPath.get(p);
  if (rect) return rect;
  let l = Infinity;
  let t = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    const x = p[i];
    const y = p[i + 1];
    if (x < l) l = x;
    if (x > r) r = x;
    if (y < t) t = y;
    if (y > b) b = y;
  }
  rect = {
    l,
    t,
    r,
    b
  };
  boundsByPath.set(p, rect);
  return rect;
}

function part(x, y, dx, dy, length2) {
  const along = x * dx + y * dy;
  return along <= 0 ? 0 : along >= length2 ? 1 : along / length2;
}

// Intersect a sampled steering edge with a round-ended swipe. A tap is
// just a swipe of zero length. Return a point on the edge for the spark.
function hit(edge, stroke, radius = 14) {
  if (!edge?.path?.length || radius < 0) return null;
  const { x, y, X, Y } = stroke;
  const l = Math.min(x, X) - radius;
  const r = Math.max(x, X) + radius;
  const t = Math.min(y, Y) - radius;
  const b = Math.max(y, Y) + radius;
  const aabb = box(edge);
  if (aabb.l > r || aabb.r < l || aabb.t > b || aabb.b < t) return null;
  const p = edge.path;
  const dx = X - x;
  const dy = Y - y;
  const d2 = dx * dx + dy * dy;
  let best = radius * radius;
  let hx;
  let hy;
  for (let i = 0; i < p.length; i += 2) {
    const ax = p[i];
    const ay = p[i + 1];
    const u = ax - x;
    const v = ay - y;
    // Each vertex needs only one projection onto the entire swipe.
    if (ax >= l && ax <= r && ay >= t && ay <= b) {
      const f = part(u, v, dx, dy, d2);
      const cross = u * dy - v * dx;
      const ds = f === 0 ? u * u + v * v : f === 1 ? (ax - X) ** 2 + (ay - Y) ** 2 : cross * cross / d2;
      if (ds <= best) {
        best = ds;
        hx = ax;
        hy = ay;
      }
    }
    if (i + 2 >= p.length) break;
    const bx = p[i + 2];
    const by = p[i + 3];
    if (ax < l && bx < l || ax > r && bx > r || ay < t && by < t || ay > b && by > b) continue;
    const ex = bx - ax;
    const ey = by - ay;
    const e2 = ex * ex + ey * ey;
    if (!e2) continue;
    // Interior crossings may miss every endpoint, even for a short stroke.
    const den = dx * ey - dy * ex;
    if (den) {
      const f = (u * ey - v * ex) / den;
      const g = (u * dy - v * dx) / den;
      if (f >= 0 && f <= 1 && g >= 0 && g <= 1) return {
        x: ax + g * ex,
        y: ay + g * ey
      };
    }
    // For disjoint segments the closest pair includes an endpoint. Cover
    // both swipe ends projected onto the interior of this edge segment.
    for (let j = 0; j <= (d2 ? 1 : 0); j++) {
      const rx = j * dx - u;
      const ry = j * dy - v;
      const f = part(rx, ry, ex, ey, e2);
      if (f <= 0 || f >= 1) continue;
      const cross = rx * ey - ry * ex;
      const ds = cross * cross / e2;
      if (ds <= best) {
        best = ds;
        hx = ax + f * ex;
        hy = ay + f * ey;
      }
    }
  }
  return hx === undefined ? null : {
    x: hx,
    y: hy
  };
}

export const cutGeometry = {
  hit,
  box
};
