// Grid connectivity, snapshots and random layout generation.

import { carve, connect } from './courseLayout.js';
import { obstacleGrid } from './driveMaps.js';
import { paddedWall as padded } from './angledClearance.js';
import { clearCellAt } from './guideCells.js';
import { buildWalls, layoutOf } from './metricWalls.js';
import { LIMITS, WALL_GRID, WALL_INSET } from './settings.js';
import { distances } from './driveGuide.js';
import { steering } from './steering.js';

// Walls grow outward, while the inner edges of the frame move inward.
// Keep the placement and visibility checks on the same boundary as steering.
export function frameFor(board, clearance, border = 0) {
  const min = WALL_INSET + clearance + Math.max(0, border);
  return { min, right: board.width - min, top: board.height - min };
}

export { padded };
const MIN_WALL_FRACTION = 0.28;
const MIN_CHANGED_FRACTION = 0.2;

// Keep hand-drawn geometry in the collision world. Such rectangles may
// span several cell faces or block a cell centre on an otherwise open link.
// Generated snapshots are immutable and reused by consecutive drives. A weak key lets old layouts go as soon as the UI releases them.
const snapshots = new WeakMap();

function blockedLinks(board, { segments, samples }, extras, clearance) {
  if (!extras.length) return undefined;
  const world = {
    walls: extras.map(rect => padded(rect, clearance)),
    limits: frameFor(board, clearance)
  };
  return Uint8Array.from(segments, ({ a, b }) =>
    +!steering.clear(world, ...samples[a], ...samples[b], 0));
}

// A manually supplied layout may have no generated walls at all.
function emptyGrid(board) {
  const grid = obstacleGrid(board, board.pitch ?? WALL_GRID);
  return { ...grid, mask: new Uint8Array(grid.segments.length),
    halls: new Uint8Array(grid.samples.length), corridors: [] };
}

export function gridFor(board, walls = board.walls ?? [], clearance = LIMITS.wallClearance) {
  if (walls === board.walls && board.lattice) return board.lattice;
  const saved = snapshots.get(walls);
  if (saved?.board === board && (saved.r === clearance || !saved.grid.extras?.length)) return saved.grid;
  // Recover connectivity after an edit. Removing a long wall reopens
  // every lane it crossed. Hand-drawn walls are tested independently.
  const source = layoutOf(walls) ?? layoutOf(walls.find(layoutOf));
  const grid = source ?? { ...(board.lattice ?? emptyGrid(board)), wallRuns: [] };
  const present = new Set(walls);
  const wallRuns = grid.wallRuns.filter(run => present.has(run.rect));
  const mask = new Uint8Array(grid.mask.length);
  for (const run of wallRuns) for (const i of run.faces) mask[i] = 1;
  const extras = walls.filter(wall => layoutOf(wall) !== grid);
  const blocked = blockedLinks(board, grid, extras, clearance);
  const snapshot = connect({ ...grid, wallRuns }, mask, blocked, extras);
  snapshots.set(walls, {
    board,
    grid: snapshot,
    r: clearance
  });
  return snapshot;
}

// Verify the actual approach to the grid at every marker as well
// as a shortest free grid path. The anchor must stay usable after a restart.
export function reachable(board, grid, world, poses, driver) {
  const cell = p => clearCellAt(grid, p.x, p.y, world);
  const goal = cell(poses[1]);
  if (goal < 0) return false;
  const d = distances(grid.links, goal);
  if (!grid.extras?.length && d.includes(-1)) return false;
  return poses.every(p => d[cell(p)] >= 0) && (!driver || d[cell(driver)] >= 0);
}

export function validateEdit(board, walls, state) {
  if (!state) return true;
  const clearance = state.clearance ?? LIMITS.wallClearance;
  const world = {
    walls: walls.map(rect => padded(rect, clearance)),
    limits: state.limits
  };
  return reachable(board, gridFor(board, walls, clearance), world, state.waypoints ?? state.poses, state.trip?.pose) || 'Keep a clear route from the driver to every goal.';
}

// Reuse the grid geometry when its spacing and dimensions match. User
// walls stay in world coordinates, so a new grid must retest crossings.
export function randomWalls(board, current = board.walls ?? [], random = Math.random, clearance = LIMITS.wallClearance, pitch = board.pitch) {
  if (pitch === undefined && !board.lattice) pitch = WALL_GRID;
  const old = pitch !== undefined && !layoutOf(current) && !current.some(layoutOf)
    ? null : gridFor(board, current, clearance);
  const sameGrid = old?.pitch === pitch && (pitch === undefined ||
    old.xLines.at(-1) === board.width && old.yLines.at(-1) === board.height);
  const layout = sameGrid ? old : pitch === undefined ? board.lattice : obstacleGrid(board, pitch);
  const extras = old ? old.extras ?? [] : current;
  const blocked = sameGrid ? old.blocked : blockedLinks(board, layout, extras, clearance);
  const { mask, halls, corridors } = carve(layout, random, { blocked });
  const grid = connect({ ...layout, halls, corridors }, mask, blocked, extras);
  const walls = buildWalls(board, grid);
  let available = 0, changed = 0, closed = 0;
  for (let i = 0; i < mask.length; i++) {
    if (blocked?.[i]) continue;
    available++;
    if (sameGrid && old.mask[i] !== mask[i]) changed++;
    if (mask[i]) closed++;
  }
  // Across a single lane, every possible divider disconnects the course.
  const singleLane = layout.cols === 1 || layout.rows === 1;
  if (!singleLane && (!available || closed < available * MIN_WALL_FRACTION ||
      sameGrid && changed < available * MIN_CHANGED_FRACTION)) return null;
  walls.push(...extras);
  snapshots.set(walls, { board, grid, r: clearance });
  return walls;
}
