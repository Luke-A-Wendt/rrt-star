// Draw the same vehicle as the planner, sized for a dropdown row.
import {POINT} from '../fleet.js';
import {vehicleBoxes} from '../vehicles.js';
import {drawPoseRing} from './goalHandle.js';
import {drawVehicle} from './vehicles.js';

function fitCanvas(canvas) {
  const {width, height} = canvas.getBoundingClientRect();
  if (!width || !height) return; // hidden header icon or closed list
  const ratio = Math.min(3, globalThis.devicePixelRatio || 1);
  const w = Math.round(width * ratio), h = Math.round(height * ratio);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return {ctx, width, height};
}

// Fit the actual bend, including any overhang, links and exposed tires.
// Use the same footprint bounds as the collision checks.
function bounds(kind, k) {
  let left = 0, bottom = 0, right = 0, top = 0;
  for (const {x, y, hx, hy, s, c} of vehicleBoxes(kind, 0, 0, 0, k)) {
    const dx = Math.abs(c) * hx + Math.abs(s) * hy;
    const dy = Math.abs(s) * hx + Math.abs(c) * hy;
    left = Math.min(left, x - dx);
    right = Math.max(right, x + dx);
    bottom = Math.min(bottom, y - dy);
    top = Math.max(top, y + dy);
  }
  return {cx:(left + right) / 2, cy:(bottom + top) / 2, w:right - left, h:top - bottom};
}

export function drawVehicleIcon(canvas, kind) {
  const view = fitCanvas(canvas);
  if (!view) return;
  const {ctx, width, height} = view;
  if (kind === POINT.key) {
    // Point has no bounding box. Fit its map ring and heading grip together.
    const radius = Math.min(.4 * height, .3 * width);
    const pixel = radius / 18;
    const x = width / 2 - 4 * pixel, y = height / 2;
    drawPoseRing(ctx, {x, y, h:0, radius, pixel, grip:{x:x + radius, y}, dotRadius:4.5 * pixel});
    return;
  }
  const k = .36;
  const {cx, cy, w, h} = bounds(kind, k);
  const ppm = Math.min(.91 * width / w, .8 * height / h);
  drawVehicle(ctx, kind, {h:0, k}, ppm, width/2 - cx*ppm, height/2 + cy*ppm);
}
