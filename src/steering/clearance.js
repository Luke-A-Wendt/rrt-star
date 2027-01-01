// All coordinates are metres. Expanded bounds double as the collision
// geometry for axis-aligned walls. A rotated plate or polygon also needs
// an exact surface check. Contact counts as a collision.
import { pointDistanceSquared, chordDistanceSquared, surplusSquared } from '../angledClearance.js';
import { BASE_WIDTH, BASE_HEIGHT, LIMITS } from '../settings.js';

const { abs, ceil, floor, max, min, sqrt } = Math;

// The clearance penalty is soft. The 5 cm offset keeps it finite at contact.
// Gap is measured outside the padded boundary. At the default setting
// the wall alone requires at least 1 / (gap + 0.05) seconds per metre.
const CLEARANCE_OFFSET = 0.05;
const CLEARANCE_SCALE = 0.5;
// At zero surplus clearance the wall speed equals this factor / slow.
export const WALL_SPEED_FACTOR = CLEARANCE_OFFSET / CLEARANCE_SCALE;

// Each level keeps nearby walls in contiguous buckets. The finest level
// handles collisions, while larger levels prove the nearest-wall distance
// in wide corridors. The extra reach must cover an entire trace step.
export const LOCAL_REACH = 1;
const RADIUS_IN_CELLS = 1.5;
const LEVEL_SCALE = 3;
const CHORD_ALLOWANCE = 0.125;

export const roomBounds = {
  min: LIMITS.border,
  right: BASE_WIDTH - LIMITS.border,
  top: BASE_HEIGHT - LIMITS.border,
};
export const GAUSS_OFFSET = 0.28867513459481287; // ±1 / (2√3) from the midpoint

export function indexWalls(state) {
  const frame = state.limits || roomBounds;
  // Bound index memory on kilometre-scale maps. Wider buckets only add
  // candidates, the final collision and proximity tests stay in metres.
  const span = max(LOCAL_REACH, (frame.right - frame.min) / 512);
  state.wallIndex = buildLevel(state.walls, frame, span);
}

function buildLevel(walls, frame, span) {
  const { min: lo, right, top } = frame;
  const radius = RADIUS_IN_CELLS * span;
  const reach = radius + CHORD_ALLOWANCE;
  const cols = ceil((right - lo) / span);
  const rows = ceil((top - lo) / span);
  const offsets = new Uint32Array(cols * rows + 1);

  // Count memberships first. Then use the cumulative end offsets as write
  // cursors, filling backwards so offsets[k] ends up at bucket k's start.
  function populate(ids) {
    for (let id = 0; id < walls.length; id++) {
      const wall = walls[id];
      const left = max(0, floor((wall.l - lo - reach) / span));
      const right = min(cols - 1, floor((wall.r - lo + reach) / span));
      const bottom = max(0, floor((wall.b - lo - reach) / span));
      const top = min(rows - 1, floor((wall.t - lo + reach) / span));
      for (let row = bottom; row <= top; row++) {
        const last = row * cols + right;
        for (let cell = row * cols + left; cell <= last; cell++) {
          if (ids) ids[--offsets[cell]] = id;
          else offsets[cell]++;
        }
      }
    }
  }

  populate(null);
  let total = 0;
  for (let i = 0; i < offsets.length; i++) {
    total += offsets[i];
    offsets[i] = total;
  }
  const ids = new Uint32Array(total);
  populate(ids);

  // No point is farther from the perimeter than half the shorter side.
  const next = walls.length && 2 * radius < min(right, top) - lo
    ? buildLevel(walls, frame, span * LEVEL_SCALE)
    : null;
  return {
    cols, lo, span, radius2: radius * radius, next, offsets, ids, walls,
    bytes: offsets.byteLength + ids.byteLength + (next?.bytes ?? 0),
  };
}

function bucket(level, x, y) {
  return floor((x - level.lo) / level.span) + level.cols * floor((y - level.lo) / level.span);
}

// Fall back to a full scan if the wall array has changed or this query
// reaches beyond the local index. These loops avoid per-sample allocations.
export function free(state, x, y, margin = 0) {
  const { min: lo, right, top } = state.limits || roomBounds;
  if (!(x > lo + margin && x < right - margin && y > lo + margin && y < top - margin)) return false;

  const grid = state.wallIndex;
  const local = grid && grid.walls === state.walls && margin >= 0 && margin <= LOCAL_REACH;
  const cell = local ? bucket(grid, x, y) : 0;
  const end = local ? grid.offsets[cell + 1] : state.walls.length;
  for (let i = local ? grid.offsets[cell] : 0; i < end; i++) {
    const wall = state.walls[local ? grid.ids[i] : i];
    if (x < wall.l - margin || x > wall.r + margin || y < wall.b - margin || y > wall.t + margin) continue;
    if (!wall.shape || pointDistanceSquared(wall.shape, x, y) <= (wall.padding + margin) ** 2) return false;
  }
  return true;
}

// Keep distances squared until the nearest wall has been found.
function nearerDistanceSquared(wall, x, y, best) {
  const dx = max(wall.l - x, 0, x - wall.r);
  if (dx * dx >= best) return best;
  const dy = max(wall.b - y, 0, y - wall.t);
  const lower = dx * dx + dy * dy;
  if (!wall.shape || lower >= best) return min(best, lower);
  return min(best, surplusSquared(pointDistanceSquared(wall.shape, x, y), wall.padding));
}

function perimeterDistanceSquared(frame, x, y) {
  const gap = max(0, min(x - frame.min, frame.right - x, y - frame.min, frame.top - y));
  return gap * gap;
}

export function wallPenalty(surplus) {
  return CLEARANCE_SCALE / (max(0, surplus) + CLEARANCE_OFFSET);
}

function penalty(distanceSquared) {
  return wallPenalty(sqrt(distanceSquared));
}

export function proximity(state, x, y) {
  let best = perimeterDistanceSquared(state.limits || roomBounds, x, y);
  if (!best) return penalty(0);

  if (state.wallIndex?.walls === state.walls) {
    for (let level = state.wallIndex; level; level = level.next) {
      const cell = bucket(level, x, y);
      for (let i = level.offsets[cell]; i < level.offsets[cell + 1]; i++) {
        best = nearerDistanceSquared(level.walls[level.ids[i]], x, y, best);
      }
      if (best <= level.radius2) break;
    }
  } else {
    for (const wall of state.walls) best = nearerDistanceSquared(wall, x, y, best);
  }
  return penalty(best);
}

// Clip the segment against each slab of the expanded wall. After testing
// the bounding boxes, axis-aligned segments need no further checks.
function hits(wall, x0, y0, x1, y1, margin) {
  const left = wall.l - margin;
  const bottom = wall.b - margin;
  const right = wall.r + margin;
  const top = wall.t + margin;
  if (max(x0, x1) < left || min(x0, x1) > right || max(y0, y1) < bottom || min(y0, y1) > top) return false;

  if (wall.shape) return chordDistanceSquared(wall.shape, x0, y0, x1, y1) <= (wall.padding + margin) ** 2;
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (!dx || !dy) return true;
  const enter = max(0, ((dx > 0 ? left : right) - x0) / dx, ((dy > 0 ? bottom : top) - y0) / dy);
  const leave = min(1, ((dx > 0 ? right : left) - x0) / dx, ((dy > 0 ? top : bottom) - y0) / dy);
  return enter <= leave;
}

function touchesPerimeter(frame, x0, y0, x1, y1, margin) {
  return min(x0, x1) <= frame.min + margin || max(x0, x1) >= frame.right - margin ||
         min(y0, y1) <= frame.min + margin || max(y0, y1) >= frame.top - margin;
}

export function clear(state, x0, y0, x1, y1, margin) {
  if (touchesPerimeter(state.limits || roomBounds, x0, y0, x1, y1, margin)) return false;
  const grid = state.wallIndex;
  const local = grid && grid.walls === state.walls && margin >= 0 &&
    max(abs(x1 - x0), abs(y1 - y0)) + margin <= grid.span;
  const cell = local ? bucket(grid, x0, y0) : 0;
  const end = local ? grid.offsets[cell + 1] : state.walls.length;
  for (let i = local ? grid.offsets[cell] : 0; i < end; i++) {
    if (hits(state.walls[local ? grid.ids[i] : i], x0, y0, x1, y1, margin)) return false;
  }
  return true;
}

// A box enclosing the chord is at least as close to a wall as any
// point on that chord. Expand by the arc deviation for a conservative
// local speed bound, even when the closest approach is between samples.
function boxGapSquared(wall, left, bottom, right, top) {
  const dx = max(wall.l - right, 0, left - wall.r);
  const dy = max(wall.b - top, 0, bottom - wall.t);
  return dx * dx + dy * dy;
}

// Share a single exact chord distance between the collision test and
// its local speed cap. Passing through an empty part of a diagonal's
// bounds should incur only the cost of the actual nearby surface.
function inspectChord(wall, x0, y0, x1, y1, lower, margin, best) {
  if (!wall.shape) {
    if (margin >= 0 && hits(wall, x0, y0, x1, y1, margin)) return -1;
    return min(lower, best);
  }
  if (lower >= best && (margin < 0 || lower > margin * margin)) return best;
  const raw = chordDistanceSquared(wall.shape, x0, y0, x1, y1);
  if (margin >= 0 && raw <= (wall.padding + margin) ** 2) return -1;
  return min(best, surplusSquared(raw, wall.padding));
}

function wallPace(distanceSquared, deviation) {
  return CLEARANCE_SCALE / (max(0, sqrt(distanceSquared) - deviation) + CLEARANCE_OFFSET);
}

// Return -1 on collision. Otherwise return the sum at the two Gauss
// points. The caller multiplies by half the arc length of this interval.
// Inspect the finest level for collisions and expand only when either
// point could still have a closer wall outside the current level.
export function chordCost(grid, frame, x0, y0, x1, y1, margin, peaks, iChord, deviation) {
  if (touchesPerimeter(frame, x0, y0, x1, y1, margin)) return -1;
  const midX = (x0 + x1) * 0.5;
  const midY = (y0 + y1) * 0.5;
  const dx = (x1 - x0) * GAUSS_OFFSET;
  const dy = (y1 - y0) * GAUSS_OFFSET;
  const ax = midX - dx, ay = midY - dy;
  const bx = midX + dx, by = midY + dy;
  let bestA = perimeterDistanceSquared(frame, ax, ay);
  let bestB = perimeterDistanceSquared(frame, bx, by);

  const left = min(x0, x1), bottom = min(y0, y1);
  const right = max(x0, x1), top = max(y0, y1);
  const gap = min(left - frame.min, bottom - frame.min, frame.right - right, frame.top - top);
  let best = gap * gap;
  for (let level = grid; level; level = level.next) {
    const cell = bucket(level, x0, y0);
    const end = level.offsets[cell + 1];
    for (let i = level.offsets[cell]; i < end; i++) {
      const wall = level.walls[level.ids[i]];
      const lower = boxGapSquared(wall, left, bottom, right, top);
      best = inspectChord(wall, x0, y0, x1, y1, lower, level === grid ? margin : -1, best);
      if (best < 0) return -1;
      bestA = nearerDistanceSquared(wall, ax, ay, bestA);
      bestB = nearerDistanceSquared(wall, bx, by, bestB);
    }
    if (max(bestA, bestB) <= level.radius2) break;
  }
  peaks[iChord] = wallPace(best, deviation);
  return penalty(bestA) + penalty(bestB);
}

export function unindexedChordCost(state, x0, y0, x1, y1, margin, peaks, iChord, deviation) {
  const frame = state.limits || roomBounds;
  if (touchesPerimeter(frame, x0, y0, x1, y1, margin)) return -1;
  const left = min(x0, x1), bottom = min(y0, y1);
  const right = max(x0, x1), top = max(y0, y1);
  const gap = min(left - frame.min, bottom - frame.min, frame.right - right, frame.top - top);
  let best = gap * gap;
  for (const wall of state.walls) {
    const lower = boxGapSquared(wall, left, bottom, right, top);
    best = inspectChord(wall, x0, y0, x1, y1, lower, margin, best);
    if (best < 0) return -1;
  }
  peaks[iChord] = wallPace(best, deviation);
  const midX = (x0 + x1) * 0.5;
  const midY = (y0 + y1) * 0.5;
  const dx = (x1 - x0) * GAUSS_OFFSET;
  const dy = (y1 - y0) * GAUSS_OFFSET;
  return proximity(state, midX - dx, midY - dy) + proximity(state, midX + dx, midY + dy);
}
