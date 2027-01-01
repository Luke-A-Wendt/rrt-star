// Exact, instantaneous distance from the union of rigid vehicle parts to
// physical wall surfaces. Each part is an oriented rectangle in metres.
import { chordDistanceSquared } from '../angledClearance.js';
import { LIMITS } from '../settings.js';
import { roomBounds } from './clearance.js';

const { abs, floor, max, min, sqrt } = Math;

function pointGap2(x, y, halfX, halfY) {
  const dx = max(0, abs(x) - halfX);
  const dy = max(0, abs(y) - halfY);
  return dx * dx + dy * dy;
}

// The four corners are the center plus or minus each half-diagonal.
// Evaluate in the other rectangle's coordinate frame.
function cornersGap2(x, y, ux, uy, vx, vy, halfX, halfY) {
  return min(
    pointGap2(x + ux + vx, y + uy + vy, halfX, halfY),
    pointGap2(x - ux - vx, y - uy - vy, halfX, halfY),
    pointGap2(x + ux - vx, y + uy - vy, halfX, halfY),
    pointGap2(x - ux + vx, y - uy + vy, halfX, halfY)
  );
}

// A convex wall may contain the part or intersect any of its sides.
// Test the converse containment case first, when the part surrounds the wall.
function polygonGap2(shape, box) {
  const { x, y, c, s, hx, hy } = box;
  const dx = shape.edges[0].x - x, dy = shape.edges[0].y - y;
  if (abs(dx * c + dy * s) <= hx && abs(dy * c - dx * s) <= hy) return 0;
  const ax = c * hx - s * hy, ay = s * hx + c * hy;
  const bx = c * hx + s * hy, by = s * hx - c * hy;
  return min(
    chordDistanceSquared(shape, x + ax, y + ay, x + bx, y + by),
    chordDistanceSquared(shape, x + bx, y + by, x - ax, y - ay),
    chordDistanceSquared(shape, x - ax, y - ay, x - bx, y - by),
    chordDistanceSquared(shape, x - bx, y - by, x + ax, y + ay)
  );
}

function nearer(wall, box, ex, ey, pad, best) {
  // Undo the point driver's padding before measuring a physical gap.
  const { x, y, c, s, hx, hy } = box;
  const left = wall.l + pad, bottom = wall.b + pad;
  const right = wall.r - pad, top = wall.t - pad;
  const gapX = max(0, left - x - ex, x - right - ex);
  const gapY = max(0, bottom - y - ey, y - top - ey);
  const lower = gapX * gapX + gapY * gapY;
  if (lower >= best) return best;
  if (wall.shape) return min(best, polygonGap2(wall.shape, box));

  // The bounds are exact for aligned parts or a part wholly opposite a face.
  if (!c || !s || (x - ex >= left && x + ex <= right) ||
      (y - ey >= bottom && y + ey <= top)) return lower;

  const wx = (right - left) / 2, wy = (top - bottom) / 2;
  const dx = x - left - wx, dy = y - bottom - wy;
  const u = c * dx + s * dy, v = c * dy - s * dx;
  // Overlap on both wall axes plus both body axes proves intersection,
  // including a crossing where neither rectangle contains a corner.
  if (!lower && abs(u) <= hx + abs(c) * wx + abs(s) * wy &&
                abs(v) <= hy + abs(s) * wx + abs(c) * wy) return 0;

  // For disjoint rectangles a closest pair contains a corner of at least
  // one rectangle. Check both directions to catch a wall tip by a long side.
  return min(best,
    cornersGap2(dx, dy, c * hx, s * hx, -s * hy, c * hy, wx, wy),
    cornersGap2(u, v, c * wx, -s * wx, s * wy, c * wy, hx, hy));
}

function nearestWall2(state, box, ex, ey, pad, best) {
  const walls = state.walls;
  const grid = state.wallIndex;
  if (grid?.walls === walls) {
    const extent = max(ex, ey);
    for (let level = grid; level; level = level.next) {
      const col = floor((box.x - level.lo) / level.span);
      const row = floor((box.y - level.lo) / level.span);
      if (col < 0 || row < 0 || col >= level.cols || row >= level.rows) break;
      const cell = col + row * level.cols;
      const end = level.offsets[cell + 1];
      for (let i = level.offsets[cell]; i < end; i++) {
        best = nearer(walls[level.ids[i]], box, ex, ey, pad, best);
        if (!best) return 0;
      }
      // An omitted padded wall is farther than this radius on at least
      // one axis. Subtract the part's reach before stopping the search.
      const bound = sqrt(level.radius2) + pad - extent;
      if (bound >= 0 && best <= bound * bound) return best;
    }
  }
  // No matching index, center outside its bounds, or unusually large part.
  for (let i = 0; i < walls.length && best; i++) best = nearer(walls[i], box, ex, ey, pad, best);
  return best;
}

export function bodyClearance(state, boxes) {
  const frame = state.limits ?? roomBounds;
  const pad = state.clearance ?? LIMITS.wallClearance;
  let best = Infinity;
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    const { x, y, c, s, hx, hy } = box;
    const ex = abs(c) * hx + abs(s) * hy;
    const ey = abs(s) * hx + abs(c) * hy;
    const gap = pad + min(x - frame.min - ex, frame.right - x - ex,
                          y - frame.min - ey, frame.top - y - ey);
    if (!(gap > 0)) return 0;
    best = nearestWall2(state, box, ex, ey, pad, min(best, gap * gap));
    if (!best) return 0;
  }
  return sqrt(best);
}
