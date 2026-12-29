// Hit-test at the start of a gesture. A drag keeps its original role even
// if the pointer later crosses another marker or leaves the map.

import { markerGeometry } from '../render/endpoints.js';
import { INTERACTION, LIMITS, VIEW_HEIGHT, BASE_WIDTH, BASE_HEIGHT } from '../settings.js';
import { invalidateLinks } from './bridges.js';
import { cutTree } from './cuts.js';
import { DEG_TO_RAD, clamp } from './geometry.js';

const { hypot, round, atan2 } = Math;

function pickGesture(state, pointer, down) {
  const zoom = state.view?.zoom ?? 1;
  let best = INTERACTION.markerRadius / zoom;
  let target;
  for (const index of [state.selected, 1 - state.selected]) {
    const pose = state.poses[index];
    const pivot = markerGeometry(pose, state.ppm, state.poses[1 - index], zoom);
    const center = hypot(down.x - pivot.x, down.y - pivot.y);
    const arrow = hypot(down.x - pivot.arrow.x, down.y - pivot.arrow.y);

    // The whole numbered disc stays draggable, including its arrow-side rim.
    const rotate = !state.fixedHeading && center > pivot.radius && arrow < center;
    const distance = rotate ? arrow : center;
    if (distance >= best) continue;
    best = distance;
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
  return {
    gesture: pointer.gesture,
    last: down,
    ...(target ?? {index: state.selected, ox: 0, oy: 0, cut: !state.options?.drive?.place})
  };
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
  const pose = state.poses[drag.index];
  state.selected = drag.index;
  if (drag.rotate) {
    const x = pointer.x - drag.pivot.x;
    const y = drag.pivot.y - pointer.y;
    if (hypot(x, y) > 5 / (state.view?.zoom ?? 1)) {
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
  if (first) state.drag = pickGesture(state, pointer, pointer.origin || pointer);
  const drag = state.drag;
  if (!drag.cut) return moveMarker(state, pointer, drag);
  cutStroke(state, pointer, drag, first);
  return false;
}
