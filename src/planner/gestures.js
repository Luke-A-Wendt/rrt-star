// Hit-test at the start of a gesture. A drag keeps its original role even
// if the pointer later crosses another marker or leaves the map.

import { goalEditable, poseRing, hitPoseRing } from '../render/goalHandle.js';
import { waypointGeometry } from '../render/endpoints.js';
import { INTERACTION, LIMITS, VIEW_HEIGHT, BASE_WIDTH, BASE_HEIGHT } from '../settings.js';
import { driverPose } from './waypoints.js';
import { invalidateLinks } from './bridges.js';
import { cutTree } from './cuts.js';
import { DEG_TO_RAD, clamp } from './geometry.js';

const { hypot, round, atan2 } = Math;

function pickTarget(state, down) {
  let best, target;
  // Only the driver and visible goal accept drags. All other positions,
  // including past and upcoming goals, remain available for cuts.
  const poses = state.waypoints ?? state.poses;
  const goal = state.goalIndex ?? 1;
  const order = state.selected === 0 ? [0, goal] : [goal, 0];
  for (const index of order) {
    if (index === goal && !goalEditable(state)) continue;
    const pose = index === 0 && state.trip ? driverPose(state) : poses[index];
    const pivot = waypointGeometry(state, index);
    // A parked driver shares the editable goal's single circle. In
    // automatic mode only the Point ring remains while waiting to shuffle.
    if (index === 0 && state.trip?.arrived && (goalEditable(state) || pivot.boxes)) continue;
    const hit = hitPoseRing(poseRing(state, pivot), down);
    if (!hit || best && (best.priority > hit.priority ||
        best.priority === hit.priority && best.distance <= hit.distance)) continue;
    const rotate = hit.rotate && !state.fixedHeading;
    best = hit;
    if (rotate) {
      const angle = atan2(pivot.y - down.y, down.x - pivot.x) / DEG_TO_RAD;
      target = {index, rotate, pivot, angleOffset: pose.h - angle};
    } else {
      target = {
        index, rotate,
        ox: pose.x * state.ppm - down.x,
        oy: VIEW_HEIGHT - pose.y * state.ppm - down.y
      };
    }
  }
  return target ?? {index: order[0], ox: 0, oy: 0, cut: !state.options?.drive?.place};
}

export function markerCursor(state, pointer) {
  const target = state.drag ?? pickTarget(state, pointer);
  if (target.cut) return 'crosshair';
  if (state.drag) return 'grabbing';
  return target.rotate ? 'grab' : 'move';
}

function cutStroke(state, pointer, drag, first) {
  const lines = [];
  const points = pointer.points?.length ? pointer.points : [pointer];
  for (const sample of points) {
    const { x, y } = drag.last;
    if (x !== sample.x || y !== sample.y || first && !lines.length) {
      lines.push({
        x,
        y,
        X: sample.x,
        Y: sample.y,
        radius: INTERACTION.cutRadius / (state.view?.zoom ?? 1),
        t: state.t
      });
    }
    drag.last = {
      x: sample.x,
      y: sample.y
    };
  }
  if (lines.length) {
    state.swapUntil = 0;
    state.joinAfter = state.t + INTERACTION.cutRepairDelay;
    cutTree(state, lines);
    state.reverse.joinAfter = state.joinAfter;
    cutTree(state.reverse, lines);
    invalidateLinks(state, lines);
  }
}

function moveMarker(state, pointer, drag) {
  let changed = false;
  const marker = (state.waypoints ?? state.poses)[drag.index];
  const driver = drag.index === 0 && Boolean(state.trip);
  state.selected = drag.index;
  // Keep both rotation thresholds inside the initial grab radius.
  const zoom = state.view?.zoom ?? 1;
  const grab = drag.rotate ? hypot(drag.origin.x - drag.pivot.x, drag.origin.y - drag.pivot.y) : Infinity;
  // Grabbing a moving driver pauses it. Commit a new departure only once
  // the pointer moves, without snapping a tap back to the original start.
  if (!drag.moved && (driver || !state.options?.drive?.place)) {
    const movement = hypot(pointer.x - drag.origin.x, pointer.y - drag.origin.y);
    if (movement < Math.min(2 / zoom, grab / 2)) return false;
  }
  const pose = driver ? driverPose(state) : marker;
  if (drag.rotate) {
    const x = pointer.x - drag.pivot.x;
    const y = drag.pivot.y - pointer.y;
    if (hypot(x, y) > Math.min(5 / zoom, grab / 2)) {
      const h = (round(atan2(y, x) / DEG_TO_RAD + drag.angleOffset) + 720) % 360;
      if (h !== pose.h) {
        pose.h = h;
        changed = true;
      }
    }
  } else {
    const inset = state.limits.min + (INTERACTION.markerInset - LIMITS.border);
    const worldX = (pointer.x + drag.ox) / state.ppm;
    const worldY = (VIEW_HEIGHT - pointer.y - drag.oy) / state.ppm;
    const x = round(clamp(worldX, inset, BASE_WIDTH * state.scale - inset) * 100) / 100;
    const y = round(clamp(worldY, inset, BASE_HEIGHT * state.scale - inset) * 100) / 100;
    if (x !== pose.x || y !== pose.y) {
      pose.x = x;
      pose.y = y;
      changed = true;
    }
  }
  if (driver && changed) Object.assign(marker, pose);
  return changed;
}

export function applyPointer(state, pointer) {
  if (!pointer.down) {
    // Even after a long hold, give the settled pose the full growth burst.
    if (state.drag?.moved && state.focus && state.reverse.focus) {
      state.focus.t = state.reverse.focus.t = state.t;
    }
    state.drag = null;
    return false;
  }
  const first = !state.drag || state.drag.gesture !== pointer.gesture;
  if (first) {
    const origin = pointer.origin || pointer;
    state.drag = {gesture: pointer.gesture, last: origin, origin, ...pickTarget(state, origin)};
  }
  const drag = state.drag;
  if (!drag.cut) return moveMarker(state, pointer, drag);
  cutStroke(state, pointer, drag, first);
  return false;
}
