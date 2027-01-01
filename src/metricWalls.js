// Generated obstacles are thin walls between nodes on the active obstacle grid.
import { WALL_GRID, WALL_INSET, WALL_THICKNESS } from './settings.js';
import { angledWall } from './wallShape.js';
import { wallRuns } from './wallRuns.js';
import { connect } from './courseLayout.js';

const HALF = WALL_THICKNESS / 2;

// A shallow copy or edit of a course retains the original lane coordinates.
// A new course releases its predecessor once the last wall is discarded.
const layouts = new WeakMap();
export const layoutOf = rect => layouts.get(rect);

// Include a half-width cap so consecutive runs meet with no corner gaps.
export function wallRect(board, x, y, X, Y, run) {
  if (x !== X && y !== Y) return angledWall([x, y, X, Y]);
  // Mount the two corridor plates outside the opening. End the
  // adjoining room walls flush so their caps do not narrow either door.
  const offset = (run?.side ?? 0) * HALF;
  if (x === X) {
    x += offset;
    X += offset;
    if (run?.flushStart) y += HALF;
    if (run?.flushEnd) Y -= HALF;
  } else {
    y += offset;
    Y += offset;
    if (run?.flushStart) x += HALF;
    if (run?.flushEnd) X -= HALF;
  }
  const left = Math.max(WALL_INSET, Math.min(x, X) - HALF);
  const bottom = Math.max(WALL_INSET, Math.min(y, Y) - HALF);
  const right = Math.min(board.width - WALL_INSET, Math.max(x, X) + HALF);
  const top = Math.min(board.height - WALL_INSET, Math.max(y, Y) + HALF);
  return [left, bottom, right - left, top - bottom].map(m => Math.round(m * 1e9) / 1e9);
}

// Only the plates themselves enter the drawing and collision lists.
// Only the legacy grid drops short stubs. On a fitted grid even a single
// face ends at the frame and must remain closed after cap clipping.
export function buildWalls(board, grid) {
  const walls = [];
  grid.wallRuns = [];
  let reopened = false;
  for (const run of wallRuns(grid)) {
    // Every generated wall is centered on its grid line. Keep legacy
    // flush-mounted rails only for the original hand-tuned snapshots.
    const rect = wallRect(board, ...run.line, grid.pitch === undefined ? run : undefined);
    if (grid.pitch === undefined && Math.max(rect[2], rect[3]) < WALL_GRID) {
      for (const face of run.faces) grid.mask[face] = 0;
      reopened = true;
      continue;
    }
    run.rect = rect;
    grid.wallRuns.push(run);
    layouts.set(rect, grid);
    walls.push(rect);
  }
  if (reopened) grid.links = connect(grid, grid.mask, grid.blocked).links;
  // A single row or column has no internal partitions. Keep its metric
  // frame and snap spacing even when there is no rectangle to carry them.
  if (!walls.length) layouts.set(walls, grid);
  return walls;
}
