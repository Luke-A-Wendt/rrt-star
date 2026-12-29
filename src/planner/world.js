// Install one immutable wall snapshot in both drawing and collision coordinates.

import { driveMaps } from '../driveMaps.js';
import { VIEW_HEIGHT, LIMITS } from '../settings.js';
import { steering } from '../steering.js';
import { frameFor, padded, gridFor } from '../wallGrid.js';
import { installPoses, startTrip } from './waypoints.js';

const { min, sqrt } = Math;

function project({ ppm }, [x, y, w, h, shape]) {
  const bounds = [x * ppm, VIEW_HEIGHT - ppm * (y + h), w * ppm, h * ppm];
  if (shape) {
    const key = shape.line ? 'line' : 'polygon';
    const points = shape[key].map((value, i) => i % 2 ? VIEW_HEIGHT - ppm * value : ppm * value);
    bounds.push({ [key]: points });
  }
  return bounds;
}

export function clearanceFor({ clearance }) {
  return Number.isFinite(clearance) && clearance > 0 ? clearance : LIMITS.wallClearance;
}

export function installWalls(state, options) {
  const board = driveMaps[state.map];
  const walls = Array.isArray(options.walls) ? options.walls : board.walls;
  state.wallEdit = options.wallEdit;
  state.fixedWalls = walls;
  state.blocks = walls.map(rect => project(state, rect));
  state.clearance = clearanceFor(options);
  state.limits = frameFor(board, state.clearance, options.border);
  state.walls = walls.map(rect => padded(rect, state.clearance));
  steering.indexWalls(state);
  state.guide = null;
  state.lattice = gridFor(board, walls, state.clearance);
  state.passages = options.passages ?? state.lattice.samples ?? board.samples;
}

export function loadMap(state, key, options) {
  const board = Object.hasOwn(driveMaps, key) ? driveMaps[key] : driveMaps.rooms;
  state.guide = null;
  state.map = board === driveMaps.rooms ? 'rooms' : key;
  state.ppm = board.ppm;
  state.scale = board.scale;
  installPoses(state, options.poses ?? board.poses);
  state.selected = 1;
  state.drag = null;
  state.editedGoals = new Set();
  installWalls(state, options);
  state.stride = min(1.6, sqrt(state.scale));
  state.cellWidth = 2 * state.stride;
  state.cols = Math.ceil(board.width / state.cellWidth);
  state.rows = Math.ceil(board.height / state.cellWidth);
  if (options.travel) startTrip(state);
  else state.trip = state.coverage = null;
}
