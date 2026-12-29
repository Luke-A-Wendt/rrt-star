// Create each prospective round off-screen. Install it only after validation.

import { clearCellAt } from './guideCells.js';
import { COURSE, LIMITS } from './settings.js';
import { steering } from './steering.js';
import { visibilityPath } from './visibilityGraph.js';
import { frameFor, gridFor, padded, randomWalls } from './wallGrid.js';

const LAYOUT_ATTEMPTS = 8;
const SMALL_LAYOUT_ATTEMPTS = 24; // fewer ways to change a compact maze while keeping enough walls
const POSE_ATTEMPTS = 16;
const SAMPLES_PER_POSE = 256;
const CELL_CENTER_SAMPLES = 192;
const MARKER_SPACING = 3.25; // at base scale, enough space for opposing arrowheads
const MARKER_INSET = 1.25;
const APPROACH = 1.7; // metres, independent of map scale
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
    grid,
    samples,
    region
  };
}

// Two short segments keep the clearance test within the spatial index.
// An intermediate marker needs both an arrival and a departure at the
// very same heading, even if the next leg will ultimately use reverse.
function clearApproach(world, p, sign) {
  const angle = p.h * Math.PI / 180;
  const dx = sign * APPROACH * Math.cos(angle), dy = sign * APPROACH * Math.sin(angle);
  const x = p.x + dx / 2, y = p.y + dy / 2;
  return steering.clear(world, p.x, p.y, x, y, .1) &&
         steering.clear(world, x, y, p.x + dx, p.y + dy, .1);
}

function poseSampler(layout, previous, random, count) {
  const { board, world, samples, region } = layout;
  const { width, height, scale } = board;
  const inset = count > 2 ? MARKER_INSET : LIMITS.border;
  const margin = Math.max(inset * scale, world.limits.min);
  const round = n => Math.round(n * 100) / 100;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  return function* candidates(poses, gap) {
    const index = poses.length;
    const old = previous[index];
    const start = poses.at(-1);
    const startRegion = start && region(start);
    for (let i = 0; i < SAMPLES_PER_POSE; i++) {
      // Favor cell interiors for a clean turn in any direction. Also
      // search off-grid free space if custom walls cover the centers.
      const center = i < CELL_CENTER_SAMPLES && samples?.length ? samples[Math.floor(random() * samples.length)] : null;
      const x = round(center ? center[0] + (random() - 0.5) * 0.9 : margin + random() * (width - 2 * margin));
      const y = round(center ? center[1] + (random() - 0.5) * 0.9 : margin + random() * (height - 2 * margin));
      if (x < margin || x > width - margin || y < margin || y > height - margin) continue;
      const h = Math.floor(random() * 360);
      const p = { x, y, h };
      if (old && (h === old.h || distance(p, old) < 1.5 * scale)) continue;
      if (start && distance(p, start) < gap * scale) continue;
      if (count > 2 && poses.some(other => distance(p, other) < MARKER_SPACING * scale)) continue;
      if (!steering.free(world, x, y, 0.5)) continue;
      const id = region(p);
      if (id <= 0 || start && id !== startRegion) continue;
      if (index > 0 && !clearApproach(world, p, -1)) continue;
      if (index < count - 1 && !clearApproach(world, p, 1)) continue;
      yield p;
    }
  };
}

// The departure and reached goals form the prefix. Leave enough space for
// the fallback destinations so an alternative never overlaps a later pose.
export function* goalCandidates(board, walls, poses, index, random, clearance) {
  const sample = poseSampler(placement(board, walls, clearance), [], random, poses.length);
  const future = poses.slice(index + 1);
  for (const p of sample(poses.slice(0, index), MARKER_SPACING)) {
    if (future.every(q => Math.hypot(p.x - q.x, p.y - q.y) >= MARKER_SPACING * board.scale)) yield p;
  }
}

export function randomPoses(board, walls = board.walls, previous = board.poses, random = Math.random, clearance = LIMITS.wallClearance) {
  const sample = poseSampler(placement(board, walls, clearance), previous, random, 2);
  for (const gap of SEPARATIONS) {
    const [start] = sample([], gap);
    if (!start) continue;
    const [goal] = sample([start], gap);
    if (goal) return [start, goal];
  }
  return null;
}

// Retain each validated prefix while sampling its next destination. A
// dead end only costs one leg. Bound backtracking on obstructed layouts.
function waypointCourse(layout, previous, random, count) {
  const { board, world, grid, walls } = layout;
  const sample = poseSampler(layout, previous, random, count);
  const poses = [], paths = [];
  let retries = 0;
  for (let attempt = 0; attempt < 4 * POSE_ATTEMPTS * count; attempt++) {
    const gap = SEPARATIONS[Math.min(retries, SEPARATIONS.length - 1)];
    const [next] = sample(poses, gap);
    if (!poses.length) {
      if (!next) return null;
      poses.push(next);
      continue;
    }
    const path = next && visibilityPath(board, grid, world, [poses.at(-1), next], { witnessOnly: true });
    if (path) {
      poses.push(next);
      paths.push(path);
      if (poses.length === count) return { walls, poses, path: paths[0], paths };
      retries = 0;
    } else if (++retries === POSE_ATTEMPTS) {
      poses.pop();
      paths.pop();
      retries = 0;
    }
  }
  return null;
}

function validCount(count) {
  const goals = count - 1;
  return Number.isInteger(count) && goals >= COURSE.minGoals && goals <= COURSE.maxGoals;
}

// A caller may request new endpoints on existing walls. Each leg must
// pass the same grid detour and collision-aware visibility tests.
export function courseOnWalls(board, walls = board.walls, previous = board.poses, random = Math.random, clearance = LIMITS.wallClearance, count = 2) {
  if (!validCount(count)) return null;
  const layout = placement(board, walls, clearance);
  if (count > 2) return waypointCourse(layout, previous, random, count);
  // Preserve the original two-pose sampling sequence for seeded replays.
  for (let i = 0; i < POSE_ATTEMPTS; i++) {
    const poses = randomPoses(board, walls, previous, random, clearance);
    if (!poses) break;
    const path = visibilityPath(board, layout.grid, layout.world, poses, { witnessOnly: true });
    if (path) return { walls, poses, path, paths: [path] };
  }
  return null;
}

export function randomCourse(board, current = board.walls, previous = board.poses, random = Math.random, clearance = LIMITS.wallClearance, count = 2) {
  if (!validCount(count)) return null;
  const attempts = board.scale === 1 ? SMALL_LAYOUT_ATTEMPTS : LAYOUT_ATTEMPTS;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const walls = randomWalls(board, current, random, clearance);
    if (!walls) continue;
    const course = courseOnWalls(board, walls, previous, random, clearance, count);
    if (course) return course;
  }
  return null;
}
