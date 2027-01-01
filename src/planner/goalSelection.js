// Reconsider only the next generated goal, once the car has actually
// finished the current leg. All distances use world coordinates in metres.
import { toSegmentSquared } from '../angledClearance.js';
import { driveMaps } from '../driveMaps.js';
import { goalCandidates } from '../randomPoses.js';
import { poseFree } from '../steering/vehicleSweep.js';
import { detourFilter, visibilityPath } from '../visibilityGraph.js';
import { cellIndex, distance, toTreePose } from './geometry.js';

const MAX_CANDIDATES = 48;
const MAX_CHECKS = 16;
const TRAIL_BUFFER = 2; // prefer at least half a corridor width
const TRAIL_RANGE = 8; // distances at which the base-map scores reach their caps
const POSE_RANGE = 16;

// Check the entire driven polyline, including reverse segments and the
// interiors of long straight runs between recorded samples.
export function trailDistance(p, trail) {
  let nearest = Infinity;
  let a = trail[0];
  for (let i = 1; i < trail.length; i++) {
    const b = trail[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const squared = toSegmentSquared(p.x - a.x, p.y - a.y, dx, dy, dx * dx + dy * dy);
    nearest = Math.min(nearest, squared);
    a = b;
  }
  return trail.length === 1 ? distance(p, a) : Math.sqrt(nearest);
}

// A completely fresh bin scores 1. Repeated visits have diminishing
// influence, and a small unsampled gap in a dense tree gets less credit.
function unexplored(state, p) {
  const { coverage, cols, rows } = state;
  const bin = cellIndex(state, p.x, p.y);
  const x = bin % cols, y = Math.floor(bin / cols);
  let sum = 0, count = 0;
  for (let j = Math.max(0, y - 1); j <= Math.min(rows - 1, y + 1); j++) {
    for (let i = Math.max(0, x - 1); i <= Math.min(cols - 1, x + 1); i++) {
      sum += 1 / (1 + coverage[j * cols + i]);
      count++;
    }
  }
  return (sum / count + 1 / (1 + coverage[bin])) / 2;
}

export function goalScore(state, p) {
  const trail = trailDistance(p, state.trip.trail);
  let spacing = Infinity;
  for (let i = 0; i <= state.goalIndex; i++) {
    spacing = Math.min(spacing, distance(p, state.waypoints[i]));
  }
  // Put off-trail choices first, then balance the three preferences.
  return (trail >= TRAIL_BUFFER ? 1 : 0)
    + 0.45 * Math.min(1, trail / (TRAIL_RANGE * state.scale))
    + 0.30 * Math.min(1, spacing / (POSE_RANGE * state.scale))
    + 0.25 * unexplored(state, p);
}

export function chooseNextGoal(state, index) {
  const { waypoints, fixedWalls, rand, clearance, lattice } = state;
  const board = state.board ?? driveMaps[state.map];
  const fallback = waypoints[index];
  const from = waypoints[index - 1], after = waypoints[index + 1];
  const passesGrid = detourFilter(board, lattice, state, after ? [from, after] : [from]);
  // An edited endpoint or tighter clearance can invalidate the old plan.
  const usable = poseFree(state, toTreePose(fallback)) && passesGrid(fallback);
  const baseline = usable ? goalScore(state, fallback) : -Infinity;
  const choices = [];
  let sampled = 0;
  for (const pose of goalCandidates(board, fixedWalls, waypoints, index, rand, clearance, state.vehicle)) {
    if (passesGrid(pose)) {
      const score = goalScore(state, pose);
      if (score > baseline) choices.push({pose, score});
    }
    if (++sampled === MAX_CANDIDATES) break;
  }

  // Check the best candidates first. Validate both affected legs so the
  // remaining course stays usable even if no later alternative is found.
  choices.sort((a, b) => b.score - a.score);
  const validLeg = (a, b) => visibilityPath(board, lattice, state, [a, b], {witnessOnly: true});
  for (const {pose} of choices.slice(0, MAX_CHECKS)) {
    if (validLeg(from, pose) && (!after || validLeg(pose, after))) return pose;
  }
  return fallback;
}
