// Positions are in logical canvas coordinates. All handle dimensions and
// touch tolerances below are in CSS pixels, independent of the map scale.
import {VIEW_WIDTH, VIEW_HEIGHT, INTERACTION} from '../settings.js';
import {bodyRadius, vehicleBoxes} from '../vehicles.js';
import {black, blueInk, orangeInk, disc, stroke, fill} from './canvas.js';

const MIN_RADIUS = 40;
const BODY_MARGIN = 13;
const DEFAULT_RING_FRACTION = .66; // diameter relative to the shorter side of the Focus pane
const GRIP_INSET = 13;
const FIT_INSET = GRIP_INSET + 1; // leaves 2 CSS pixels beyond the outlined heading tip
const MIN_FIT_SIDE = 2 * (MIN_RADIUS + FIT_INSET);
const GRIP_HIT = 22; // 44 CSS pixels across the arrow, clipped at the rim
const overview = {left: 0, top: 0, right: VIEW_WIDTH, bottom: VIEW_HEIGHT};

// Minimum radius about the path reference, in metres. Project the centre
// into each box's local axes to find its farthest corner. Heading cancels.
function markerReach(vehicle, k) {
  let reach = 0;
  for (const {x, y, c, s, hx, hy} of vehicleBoxes(vehicle, 0, 0, 0, k)) {
    const along = Math.abs(x * c + y * s) + hx;
    const across = Math.abs(y * c - x * s) + hy;
    reach = Math.max(reach, Math.hypot(along, across));
  }
  return reach;
}

// Solve the same ring geometry used for painting and hit testing. The
// footprint scales with the map, while the rim and grip margins stay in CSS pixels.
export function markerFit(vehicle, k, shortSide) {
  const reach = markerReach(vehicle, k);
  const side = Math.max(MIN_FIT_SIDE, shortSide);
  const radius = Math.max(MIN_RADIUS, side * DEFAULT_RING_FRACTION / 2);
  if (!reach) {
    // Invert the Point ring's zoom rule without changing its manual scale.
    return {
      initial: INTERACTION.pointSpan * (side / 2 - FIT_INSET) / radius,
      closest: INTERACTION.minPointSpan,
    };
  }
  return {
    initial: reach * side / (radius - BODY_MARGIN),
    closest: reach * side / (side / 2 - 3), // manual zoom still keeps the body in view
  };
}

export function goalEditable(state) {
  // In manual mode the driver can wait on the goal indefinitely. Keep
  // the handle available to send it to a new destination.
  return !state.trip?.arrived || state.options?.drive?.autoCourse === false;
}

// At an edge keep the axle fixed and move the grip to the nearest visible
// point of the rim. Its triangle still points along the true heading.
// Rotation uses the change in pointer angle from the actual grab point.
function visibleGrip({x, y, h}, radius, bounds, inset) {
  const left = bounds.left + inset, right = bounds.right - inset;
  const top = bounds.top + inset, bottom = bounds.bottom - inset;
  const tip = {x: x + radius * Math.cos(h), y: y - radius * Math.sin(h)};
  const inside = (u, v) => u >= left && u <= right && v >= top && v <= bottom;
  if (inside(tip.x, tip.y)) return tip;

  let best, distance = Infinity;
  function consider(u, v) {
    if (!inside(u, v)) return;
    const d = Math.hypot(u - tip.x, v - tip.y);
    if (d < distance) {
      distance = d;
      best = {x: u, y: v};
    }
  }
  for (const edge of [left, right]) {
    if (Math.abs(edge - x) > radius) continue;
    const offset = Math.sqrt(radius ** 2 - (edge - x) ** 2);
    consider(edge, y + offset);
    consider(edge, y - offset);
  }
  for (const edge of [top, bottom]) {
    if (Math.abs(edge - y) > radius) continue;
    const offset = Math.sqrt(radius ** 2 - (edge - y) ** 2);
    consider(x + offset, edge);
    consider(x - offset, edge);
  }
  // In the follow camera a long trailer's turning circle can surround
  // the entire pane. Keep the direction control within reach there too.
  return best ?? {x: Math.max(left, Math.min(right, tip.x)),
                  y: Math.max(top, Math.min(bottom, tip.y))};
}

export function goalHandle(state, pivot) {
  return goalEditable(state) ? poseRing(state, pivot) : null;
}

// Both markers use the same physical reach, screen-space padding and
// edge handling. Point mode uses these rings as its entire pose display.
export function poseRing(state, pivot) {
  const {x, y, h} = pivot;
  const bounds = state.view?.bounds ?? overview;
  if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
  const focus = state.view?.focus;
  const halfPane = Math.min(bounds.right - bounds.left, bounds.bottom - bounds.top) / 2;
  // Scale the handles down only when the entire pane is smaller than the marker.
  const cssPixel = state.view?.pixel ?? 1 / (state.view?.zoom ?? 1);
  const pixel = focus ? Math.min(cssPixel, 2 * halfPane / MIN_FIT_SIDE) : cssPixel;
  const reach = pivot.ppm
    ? (focus ? markerReach(state.vehicle, pivot.k) : bodyRadius(state.vehicle)) * pivot.ppm
    : 0;
  let radius = Math.max(MIN_RADIUS * pixel, reach + BODY_MARGIN * pixel);
  // A Point has no body to magnify. Scale the marker with the follow
  // view while leaving room for the heading grip at the closest zoom.
  if (!pivot.ppm && focus && state.view.span) {
    const desired = (halfPane - FIT_INSET * pixel) * INTERACTION.pointSpan / state.view.span;
    radius = Math.max(radius, Math.min(desired, halfPane - GRIP_INSET * pixel));
  }
  const grip = visibleGrip(pivot, radius, bounds, GRIP_INSET * pixel);
  // Shrink the dot on small vehicles without shrinking the touch target.
  const dotRadius = reach ? Math.min(4.5 * pixel, Math.max(2 * pixel, reach / 3)) : 4.5 * pixel;
  return {x, y, h, radius, pixel, grip, dotRadius};
}

export function hitPoseRing(handle, point) {
  if (!handle) return null;
  const {x, y, pixel, grip, radius, dotRadius} = handle;
  const center = Math.hypot(point.x - x, point.y - y);
  // A projected point on the rim can round slightly inward. Only when
  // the entire rim is offscreen does the grip move inside the circle.
  const edge = Math.min(radius, Math.hypot(grip.x - x, grip.y - y));
  const epsilon = 1e-7 * pixel;
  if (center >= edge - epsilon) {
    const distance = Math.hypot(point.x - grip.x, point.y - grip.y);
    if (distance <= GRIP_HIT * pixel + epsilon) return {rotate:true, distance, priority:1};
  }
  // In overlapping circles a visible reference dot takes precedence
  // over an arrow, then the closest circle center wins.
  return center <= radius + epsilon ? {rotate:false, distance:center, priority:center <= dotRadius ? 2 : 0} : null;
}

export function drawPoseRing(ctx, handle, drag) {
  const {x, y, h, radius, pixel, grip} = handle;
  const active = drag && !drag.cut;
  const turning = active && drag.rotate;
  ctx.save();
  // A narrow dark outline keeps the orange visible over walls and trees.
  disc(ctx, x, y, radius, black, (turning ? 6 : 4.5) * pixel);
  stroke(ctx, orangeInk, (turning ? 3 : 2) * pixel);

  // Separate the reference point from the matching blue route beneath it.
  const dot = active && !turning ? 6 * pixel : handle.dotRadius;
  disc(ctx, x, y, dot + Math.min(1.8 * pixel, .4 * dot), black);
  disc(ctx, x, y, dot, blueInk);

  ctx.translate(grip.x, grip.y);
  ctx.rotate(-h);
  ctx.scale(pixel, pixel);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(10, 0);
  ctx.lineTo(-7, -8);
  ctx.lineTo(-4.5, 0);
  ctx.lineTo(-7, 8);
  ctx.closePath();
  stroke(ctx, black, 4);
  fill(ctx, orangeInk);
  ctx.restore();
}
