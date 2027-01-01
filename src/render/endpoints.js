// The same geometry drives painting and pointer selection for each vehicle.
// Canvas y points down. Solver headings are radians, editable poses use degrees.
import {DEFAULT_PPM, VIEW_HEIGHT, VIEW_WIDTH} from '../settings.js';
import {hasBody, noseIndex, vehicleBoxes} from '../vehicles.js';
import {halo} from './canvas.js';
import {poseRing} from './goalHandle.js';
import {marker} from './motion.js';
import {drawVehicle, DRIVER_INK, GOAL_INK} from './vehicles.js';

const MIN_VEHICLE_PPM = 20; // common overview scale for all vehicles on large maps

// Locate the Point marker’s visible heading grip in logical coordinates.
export function handle(pose, ppm = DEFAULT_PPM, zoom = 1) {
  const point = staticPoint({poses: [pose], ppm}, 0);
  return poseRing({view: {zoom}}, point)?.grip;
}

// Project each oriented rectangle onto the world axes. The distances are
// measured in metres from the reference axle, including articulated links.
function footprintReach(vehicle, {h, k}) {
  let left = 0, right = 0, up = 0, down = 0;
  for (const {x, y, c, s, hx, hy} of vehicleBoxes(vehicle, 0, 0, h, k)) {
    const dx = Math.abs(c) * hx + Math.abs(s) * hy;
    const dy = Math.abs(s) * hx + Math.abs(c) * hy;
    left = Math.max(left, dx - x);
    right = Math.max(right, dx + x);
    up = Math.max(up, dy + y);
    down = Math.max(down, dy - y);
  }
  return {left, right, up, down};
}

function vehicleScale(state) {
  const ppm = state.ppm ?? DEFAULT_PPM;
  // On fitted grids the vehicle must never appear to occupy the next
  // corridor. Keep both silhouettes and their drag handles to scale.
  if (state.lattice?.pitch || state.view?.focus || state.view?.zoom > 1 || ppm >= MIN_VEHICLE_PPM) return ppm;

  // For a magnified overview icon, shrink both markers together near a
  // boundary. Their axles and pointer handles stay at the true map poses.
  const driver = marker(state) ?? staticPoint(state, 0);
  const goal = staticPoint(state, 1);
  let scale = MIN_VEHICLE_PPM;
  for (const point of [driver, goal]) {
    const {left, right, up, down} = footprintReach(state.vehicle, point);
    scale = Math.min(scale, point.x / left, (VIEW_WIDTH - point.x) / right,
      point.y / up, (VIEW_HEIGHT - point.y) / down);
  }
  return Math.max(ppm, scale);
}

// The cab pivots with curvature. Build the nose handle and body hit regions
// from the same local boxes used by the planner, scaled only for display.
function bodyGeometry(state, point) {
  const {x, y, h, k, ppm} = point;
  const boxes = vehicleBoxes(state.vehicle, 0, 0, h, k);
  const front = boxes[noseIndex(state.vehicle)];
  const arrow = {
    x: x + (front.x + front.c * front.hx) * ppm,
    y: y - (front.y + front.s * front.hx) * ppm,
  };
  return {...point, boxes, front, arrow};
}

// The target and its drag handles always describe the straight arrival pose.
function staticPoint(state, index) {
  const pose = state.poses[index];
  const ppm = state.ppm ?? DEFAULT_PPM;
  return {
    x: pose.x * ppm, y: VIEW_HEIGHT - pose.y * ppm, h: pose.h * Math.PI / 180,
    k: index === 0 ? pose.k ?? 0 : 0, rate: 0,
  };
}

// A moving preview can be between waypoints. Project its live state
// once for both the vehicle artwork and its reference marker.
export function displayPose(state, point) {
  if (hasBody(state)) return {...point, ppm:vehicleScale(state)};
  const {x, y, h} = point;
  return {x, y, h};
}

export function waypointGeometry(state, index) {
  if (index !== 0 && index !== (state.goalIndex ?? 1)) return null;
  const point = index === 0 && state.trip ? marker(state) : staticPoint(state, index === 0 ? 0 : 1);
  const pose = displayPose(state, point);
  return hasBody(state) ? bodyGeometry(state, pose) : pose;
}

function drawBody(ctx, state, point, target) {
  const ppm = point.ppm ?? vehicleScale(state);
  // Draw attention to small markers without enlarging their footprints.
  if (ppm < 12 && !state.view?.focus && state.lattice?.pitch) {
    halo(ctx, point.x, point.y, 30, target ? GOAL_INK : DRIVER_INK);
  }
  drawVehicle(ctx, state.vehicle, point, ppm, point.x, point.y, target);
}

export function drawGoal(ctx, state, goal) {
  if (hasBody(state)) drawBody(ctx, state, goal, true);
}

export function drawDriver(ctx, state, point) {
  if (hasBody(state)) drawBody(ctx, state, point, false);
}
