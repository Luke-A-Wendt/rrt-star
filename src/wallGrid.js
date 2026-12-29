// Grid connectivity, snapshots and random layout generation.

import { carve, connect } from './courseLayout.js';
import { paddedWall as padded } from './angledClearance.js';
import { clearCellAt } from './guideCells.js';
import { buildWalls, layoutOf } from './metricWalls.js';
import { LIMITS, WALL_INSET } from './settings.js';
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

export function gridFor(board, walls, clearance = LIMITS.wallClearance) {
  if (walls === board.walls) return board.lattice;
  const saved = snapshots.get(walls);
  if (saved?.board === board && (saved.r === clearance || !saved.grid.extras?.length)) return saved.grid;
  // Recover connectivity after an edit. Removing a long wall reopens
  // every lane it crossed. Hand-drawn walls are tested independently.
  const source = layoutOf(walls.find(layoutOf));
  const grid = source ?? { ...board.lattice, wallRuns: [] };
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
  return reachable(board, gridFor(board, walls, clearance), world, state.waypoints ?? state.poses, state.trip?.pose) || 'Keep a clear route between the arrow and all poses.';
}

// Keep custom edits but regenerate the walls on the 4 m grid.
export function randomWalls(board, current = board.walls, random = Math.random, clearance = LIMITS.wallClearance) {
  const old = gridFor(board, current, clearance);
  const { segments, extras, blocked } = old;
  // The lane centres stay fixed, so hand-drawn walls block the same
  // crossings after the maze is regenerated.
  const { mask, halls, corridors } = carve(old, random, { blocked });
  const grid = connect({ ...board.lattice, halls, corridors }, mask, blocked, extras);
  const walls = buildWalls(board, grid);
  let available = 0, changed = 0, closed = 0;
  for (let i = 0; i < segments.length; i++) {
    if (blocked?.[i]) continue;
    available++;
    if (old.mask[i] !== grid.mask[i]) changed++;
    if (grid.mask[i]) closed++;
  }
  if (!available || closed < available * MIN_WALL_FRACTION || changed < available * MIN_CHANGED_FRACTION) return null;
  if (extras) walls.push(...extras);
  snapshots.set(walls, { board, grid, r: clearance });
  return walls;
}
