import { newTrip } from '../driveTrip.js';
import { DEG_TO_RAD, toTreePose } from './geometry.js';

// Coverage belongs to the drive, so a cut or steering reset never erases it.
export function startTrip(state) {
  state.trip = newTrip(toTreePose(state.poses[0]));
  state.coverage = state.waypoints && state.options?.drive?.adaptiveGoals
    ? new Uint8Array(state.cols * state.rows) : null;
}

// Dragging the arrow starts at its current pose. Solver headings are radians,
// while editable poses use degrees and specify position and heading only.
export function driverPose(state) {
  const { x, y, h } = state.trip.pose;
  return { x, y, h: (h / DEG_TO_RAD + 360) % 360 };
}

// Index 0 holds the departure. Only the active goal is visible.
// The trees work with a pair. The moving start comes from the trip, so
// reaching a goal cannot reset the gear or curvature.
export function installPoses(state, poses, goalIndex = 1) {
  // Only the initial departure can inherit curvature from an existing pose.
  const points = poses.map(pose => ({ ...pose }));
  for (let i = 1; i < points.length; i++) {
    if (points[i].k !== undefined) points[i].k = 0;
  }
  state.waypoints = points.length > 2 ? points : null;
  state.goalIndex = goalIndex < points.length ? goalIndex : 1;
  state.poses = [points[0], points[state.goalIndex]];
}

export function hasNextGoal(state) {
  return !!state.waypoints && state.goalIndex + 1 < state.waypoints.length;
}

export function targetPose(state, index) {
  state.goalIndex = index;
  state.selected = index;
  if (state.waypoints) state.poses[1] = state.waypoints[index];
}
