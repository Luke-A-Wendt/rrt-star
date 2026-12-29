// The same geometry drives painting and pointer selection for both arrows.
// Canvas y points down. Solver headings are radians, editable poses use degrees.
import {DEFAULT_PPM, VIEW_HEIGHT, VIEW_WIDTH} from '../settings.js';
import {black, orangeInk, disc, fill, halo, stroke} from './canvas.js';
import {marker} from './motion.js';

const ARROW_SCALE = 1.15;
const ARROW_TIP = 17;
const GOAL_RADIUS_METERS = 0.5;
const MIN_RING_RADIUS = 25; // logical pixels, just beyond the arrow tip

// Keep an outward-facing tip accessible at the edge of the overview without
// changing the underlying pose. The follow camera can see beyond the board.
function fitTip(value, offset, span, inset) {
  if (offset < 0) return Math.max(value, inset - offset);
  if (offset > 0) return Math.min(value, span - inset - offset);
  return value;
}

export function arrowGeometry(point, zoom = 1) {
  const {h} = point;
  const size = ARROW_SCALE * (zoom > 1 ? 1.45 : 1) / zoom;
  const dx = ARROW_TIP * size * Math.cos(h);
  const dy = -ARROW_TIP * size * Math.sin(h);
  const x = zoom > 1 ? point.x : fitTip(point.x, dx, VIEW_WIDTH, 3 * size);
  const y = zoom > 1 ? point.y : fitTip(point.y, dy, VIEW_HEIGHT, 3 * size);
  return {x, y, h, size, radius: 10 * size, arrow: {x: x + dx, y: y + dy}};
}

export function markerGeometry(pose, ppm = DEFAULT_PPM, zoom = 1) {
  return arrowGeometry({
    x: pose.x * ppm,
    y: VIEW_HEIGHT - pose.y * ppm,
    h: pose.h * Math.PI / 180,
  }, zoom);
}

export function handle(pose, ppm, zoom) {
  return markerGeometry(pose, ppm, zoom).arrow;
}

export function waypointGeometry(state, index) {
  const zoom = state.view?.zoom ?? 1;
  if (index === 0) {
    return state.trip ? arrowGeometry(marker(state), zoom) : markerGeometry(state.poses[0], state.ppm, zoom);
  }
  if (index !== (state.goalIndex ?? 1)) return null;
  return markerGeometry(state.poses[1], state.ppm, zoom);
}

export function drawGoal(ctx, state) {
  const goal = waypointGeometry(state, state.goalIndex ?? 1);
  const zoom = state.view?.zoom ?? 1;
  const ppm = state.ppm ?? DEFAULT_PPM;
  // The arrow stays readable as maps grow, so keep the ring outside it.
  const radius = Math.max(GOAL_RADIUS_METERS * ppm, MIN_RING_RADIUS / zoom);
  drawArrow(ctx, goal);
  disc(ctx, goal.x, goal.y, radius, black, 6 / zoom);
  disc(ctx, goal.x, goal.y, radius, orangeInk, 3 / zoom);
}

export function drawArrow(ctx, {x, y, h, size}) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-h);
  ctx.scale(size, size);
  halo(ctx, 0, 0, 35, orangeInk);
  ctx.beginPath();
  ctx.moveTo(ARROW_TIP, 0);
  ctx.lineTo(-12, -12);
  ctx.lineTo(-8, 0);
  ctx.lineTo(-12, 12);
  ctx.closePath();
  ctx.lineJoin = 'round';
  stroke(ctx, black, 10);
  stroke(ctx, orangeInk, 3);
  fill(ctx, orangeInk);
  ctx.restore();
}
