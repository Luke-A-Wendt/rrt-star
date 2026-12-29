// Create each prospective round off-screen. Install it only after validation.

import { clearCellAt } from './guideCells.js';
import { LIMITS } from './settings.js';
import { steering } from './steering.js';
import { visibilityPath } from './visibilityGraph.js';
import { frameFor, gridFor, padded, randomWalls } from './wallGrid.js';

const LAYOUT_ATTEMPTS = 8;
const SMALL_LAYOUT_ATTEMPTS = 24; // fewer ways to change a compact maze while keeping enough walls
const POSE_ATTEMPTS = 16;
const SAMPLES_PER_POSE = 256;
const CELL_CENTER_SAMPLES = 192;
const SEPARATIONS = [9, 9, 9, 6, 6, 4, 3, 2];

// Use exactly the same open doorways as Dijkstra, including obstructions
// from custom walls. A pose also needs a clear approach to its own cell.
function regions(grid, samples, world) {
  const { links } = grid;
  const component = new Int32Array(links.length);
  const queue = new Int32Array(links.length);
  for (let i = 0; i < links.length; i++) {
    if (component[i]) continue;
    queue[0] = i;
    component[i] = i + 1;
    let end = 1;
    for (let j = 0; j < end; j++) {
      for (const k of links[queue[j]]) {
        if (!component[k]) {
          component[k] = i + 1;
          queue[end++] = k;
        }
      }
    }
  }
  return ({ x, y }) => {
    const k = clearCellAt(grid, x, y, world, samples);
    return k < 0 ? 0 : component[k];
  };
}

// Each course has an immutable wall snapshot. Cache just the current one
// for repeated drives. Stock cell centers are connected by construction.
let cached;

function placement(board, walls, clearance) {
  if (cached?.board === board && cached.walls === walls && cached.world.clearance === clearance) return cached;
  const world = {
    clearance,
    limits: frameFor(board, clearance),
    walls: walls.map(rect => padded(rect, clearance))
  };
  steering.indexWalls(world);
  const grid = gridFor(board, walls, clearance);
  const samples = grid.samples ?? board.samples;
  const region = regions(grid, samples, world);
  return cached = {
    board,
    walls,
    world,
    samples,
    region
  };
}

export function randomPoses(board, walls = board.walls, previous = board.poses, random = Math.random, clearance = LIMITS.wallClearance) {
  const { width, height, scale } = board;
  const { world, samples, region } = placement(board, walls, clearance);
  // Reserve space for the visible marker. Steering clearances and
  // approach distances stay in metres regardless of camera zoom.
  const margin = Math.max(LIMITS.border * scale, world.limits.min);
  const round = n => Math.round(n * 100) / 100;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  function sample(start, gap) {
    const old = previous[start ? 1 : 0];
    const length = start ? -1.7 : 1.7;
    const startRegion = start && region(start);
    for (let i = 0; i < SAMPLES_PER_POSE; i++) {
      // Favor cell interiors for a clean turn in any direction. Also
      // search off-grid free space if custom walls cover the centers.
      const center = i < CELL_CENTER_SAMPLES && samples?.length ? samples[Math.floor(random() * samples.length)] : null;
      const x = round(center ? center[0] + (random() - 0.5) * 0.9 : margin + random() * (width - 2 * margin));
      const y = round(center ? center[1] + (random() - 0.5) * 0.9 : margin + random() * (height - 2 * margin));
      if (x < margin || x > width - margin || y < margin || y > height - margin) continue;
      const h = Math.floor(random() * 360);
      const p = {
        x,
        y,
        h
      };
      const id = region(p);
      if (id <= 0 || h === old.h || distance(p, old) < 1.5 * scale) continue;
      if (start && (startRegion !== id || distance(p, start) < gap * scale)) continue;
      if (!steering.free(world, x, y, 0.5)) continue;
      const angle = h * Math.PI / 180;
      if (steering.clear(world, x, y, x + length * Math.cos(angle), y + length * Math.sin(angle), 0.1)) return p;
    }
    return null;
  }
  for (const gap of SEPARATIONS) {
    const start = sample(null);
    const goal = start && sample(start, gap);
    if (goal) return [start, goal];
  }
  return null;
}

// Build and validate a complete round before touching the active editor
// or solver. Try other poses on the same walls before carving again.
export function randomCourse(board, current = board.walls, previous = board.poses, random = Math.random, clearance = LIMITS.wallClearance) {
  const attempts = board.scale === 1 ? SMALL_LAYOUT_ATTEMPTS : LAYOUT_ATTEMPTS;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const walls = randomWalls(board, current, random, clearance);
    if (!walls) continue;
    const grid = gridFor(board, walls, clearance);
    const { world } = placement(board, walls, clearance);
    for (let i = 0; i < POSE_ATTEMPTS; i++) {
      const poses = randomPoses(board, walls, previous, random, clearance);
      if (!poses) break;
      const path = visibilityPath(board, grid, world, poses);
      if (path) return {
        walls,
        poses,
        path
      };
    }
  }
  return null;
}
