// Create each prospective round off-screen. Install it only after validation.

import { boardForWalls, gridBoard, mazePitch, minimumPitch, overviewBoard } from './mazeScale.js';
import { vehicleBoxes } from './vehicles.js';
import { construction } from './construction.js';
import { bodyClearance } from './steering/bodyClearance.js';
import { poseFree } from './steering/vehicleSweep.js';
import { toTreePose } from './planner/geometry.js';
import { clearCellAt } from './guideCells.js';
import { COURSE, LIMITS, WALL_GRID, WALL_THICKNESS } from './settings.js';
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
const MANEUVER_TRAVEL = 0.85; // preferred straight approach and departure in metres
const EXTRA_CLEARANCE = 0.18; // preferred buffer beyond the hard limit in metres
const MIN_LANE_ALIGNMENT = 0.5; // cos(60 degrees)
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

// Generated poses have zero curvature. At this heading each tire, hull
// and cab sweeps a longer rectangle along a short straight approach.
// Prefer enough room on both ends for a first move in either gear.
function hasManeuverRoom(model, pose) {
  const boxes = vehicleBoxes(model.vehicle, pose.x, pose.y, pose.h);
  for (const box of boxes) box.hx += MANEUVER_TRAVEL;
  return bodyClearance(model, boxes) > model.clearance + EXTRA_CLEARANCE;
}

function poseSampler(layout, previous, random, count, vehicle) {
  const model = vehicle && vehicle !== 'arrow' ? { ...layout.world, vehicle } : null;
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
      if (model) {
        const pose = toTreePose(p);
        const fits = i < CELL_CENTER_SAMPLES ? hasManeuverRoom : poseFree;
        if (!fits(model, pose)) continue;
      }
      yield p;
    }
  };
}

// The departure and reached goals form the prefix. Leave enough space for
// the fallback destinations so an alternative never overlaps a later pose.
export function* goalCandidates(board, walls, poses, index, random, clearance, vehicle) {
  const sample = poseSampler(placement(board, walls, clearance), [], random, poses.length, vehicle);
  const future = poses.slice(index + 1);
  for (const p of sample(poses.slice(0, index), MARKER_SPACING)) {
    if (future.every(q => Math.hypot(p.x - q.x, p.y - q.y) >= MARKER_SPACING * board.scale)) yield p;
  }
}

export function randomPoses(board, walls = board.walls, previous = board.poses, random = Math.random, clearance = LIMITS.wallClearance, vehicle) {
  const sample = poseSampler(placement(board, walls, clearance), previous, random, 2, vehicle);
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
function waypointCourse(layout, previous, random, count, vehicle) {
  const { board, world, grid, walls } = layout;
  const sample = poseSampler(layout, previous, random, count, vehicle);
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

// Prefer a heading compatible with the first or last lane when a
// long vehicle might otherwise need to turn around in a narrow passage.
function laneAlignment(pose, path, direction) {
  const { x, y, hx, hy } = toTreePose(pose);
  // The nearest guide vertex is often the center of the same cell.
  const index = direction > 0 ? 1 : -2;
  let [u, v] = path.at(index);
  if (path.length > 2 && Math.hypot(u - x, v - y) < 1.5) [u, v] = path.at(index + direction);
  return direction * ((u - x) * hx + (v - y) * hy) / Math.max(1e-6, Math.hypot(u - x, v - y));
}

function validCount(count) {
  const goals = count - 1;
  return Number.isInteger(count) && goals >= COURSE.minGoals && goals <= COURSE.maxGoals;
}

// Very long rigs may fit in just one straight run on a whole map.
// Find those runs in the existing maze before sampling poses. No walls
// move, and all candidates still go through the full collision test.
function straightSamples({links, cols, dx}, samples, length, clearance) {
  const required = length + WALL_THICKNESS + 2 * clearance;
  if (required < 4 * dx) return samples;
  const candidates = [];
  for (const step of [1, cols]) {
    for (let first = 0; first < links.length; first++) {
      if (links[first].includes(first - step)) continue;
      let last = first;
      while (links[last].includes(last + step)) last += step;
      if ((1 + (last - first) / step) * dx <= required) continue;
      for (let k = first; k <= last; k += step) candidates.push(samples[k]);
    }
  }
  return candidates;
}

// In a tight maze, an arbitrary heading or extra approach margin can
// reject every otherwise legal pose. Sample down the actual lanes and
// test the complete straight footprint without adding maneuvering space.
// The guide checks only connectivity. The planner must find its own turns.
function laneCourse(layout, random, count, vehicle) {
  const {board, grid, world, walls, region} = layout;
  const model = {...world, vehicle};
  const length = construction(vehicle)?.length ?? 0;
  // An open board may have just one guide vertex for up to 17 poses.
  // Sample the whole frame and verify every footprint and connecting leg.
  const open = grid.cols === 1 || grid.rows === 1;
  const samples = open || grid.sparse ? layout.samples :
    straightSamples(grid, layout.samples, length, world.clearance);
  if (!samples.length) return null;
  const poses = [], paths = [];
  let component;
  for (let i = 0; i < 100 * count; i++) {
    const [u, v] = open ? [random() * board.width, random() * board.height] :
      samples[Math.floor(random() * samples.length)];
    const heading = Math.floor(random() * 4) * 90;
    const fine = i >= 40 * count;
    const shift = fine && !open ? (random() - .5) * grid.dx : 0;
    const separation = open ? MARKER_SPACING * board.scale : (fine ? .16 : .95) * grid.dx;
    for (const angle of [0, 180, 90, 270]) {
      const h = (heading + angle) % 360;
      const x = u + (h % 180 ? 0 : shift), y = v + (h % 180 ? shift : 0);
      if (poses.some(p => Math.hypot(p.x - x, p.y - y) < separation)) continue;
      const pose = {x, y, h};
      if (!poseFree(model, toTreePose(pose))) continue;
      const id = region(pose);
      if (!id || component && id !== component) continue;
      if (poses.length) {
        const path = visibilityPath(board, grid, world, [poses.at(-1), pose], {directGuide:true});
        if (!path) continue;
        paths.push(path);
      }
      component = id;
      poses.push(pose);
      if (poses.length === count) return {walls, poses, path:paths[0], paths};
      break;
    }
  }
  return null;
}

// A caller may request new endpoints on existing walls. On tight maps,
// keep the connectivity check without demanding a particular detour.
export function courseOnWalls(board, walls = board.walls, previous = board.poses, random = Math.random, clearance = LIMITS.wallClearance, count = 2, vehicle) {
  if (!validCount(count)) return null;
  board = boardForWalls(board, walls);
  const layout = placement(board, walls, clearance);
  const {grid} = layout;
  const body = construction(vehicle);
  const tight = body && (body.length >= grid.pitch || grid.pitch < minimumPitch(vehicle, clearance) + 1);
  const crowded = count > 4 && grid.pitch > WALL_GRID;
  if (grid.pitch && (grid.sparse || grid.pitch < WALL_GRID || grid.samples.length < 48 || crowded || tight)) {
    return laneCourse(layout, random, count, vehicle);
  }
  if (count > 2) return waypointCourse(layout, previous, random, count, vehicle);
  let fallback = null, bestAlignment = -Infinity;
  for (let i = 0; i < POSE_ATTEMPTS; i++) {
    const poses = randomPoses(board, walls, previous, random, clearance, vehicle);
    if (!poses) break;
    const path = visibilityPath(board, layout.grid, layout.world, poses, { witnessOnly: true });
    if (!path) continue;
    const course = { walls, poses, path, paths: [path] };
    if (!vehicle) return course;
    const alignment = Math.min(laneAlignment(poses[0], path, 1), laneAlignment(poses[1], path, -1));
    if (alignment >= MIN_LANE_ALIGNMENT) return course;
    if (alignment > bestAlignment) {
      fallback = course;
      bestAlignment = alignment;
    }
  }
  return fallback;
}

export function randomCourse(board, current = board.walls, previous = board.poses, random = Math.random,
  clearance = LIMITS.wallClearance, count = 2, vehicle, pitch = mazePitch(vehicle), square) {
  if (!validCount(count) || !Number.isFinite(pitch) || pitch < minimumPitch(vehicle, clearance) || pitch > COURSE.maxGridSize) return null;
  const attempts = board.scale === 1 ? SMALL_LAYOUT_ATTEMPTS : LAYOUT_ATTEMPTS;
  // The interactive planner supplies metres per square. Standalone courses
  // can still request a stock number of obstacle intervals by template.
  board = square === undefined ? gridBoard(board, pitch) : overviewBoard(square);
  for (let attempt = 0; attempt < attempts; attempt++) {
    const walls = randomWalls(board, current, random, clearance, pitch);
    if (!walls) continue;
    // Complete the maze before sampling a single pose. No path is stored
    // for the planner, and no wall changes to accommodate a turn.
    const course = courseOnWalls(board, walls, previous, random, clearance, count, vehicle);
    if (course) return course;
  }
  return null;
}
