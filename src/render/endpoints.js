// Pose headings use degrees, counterclockwise in world space. Canvas y grows down.
import {VIEW_WIDTH as W, VIEW_HEIGHT as H, DEFAULT_PPM} from '../settings.js';
import {black, white, disc, halo, line, stroke, fill} from './canvas.js';

const DISC_RADIUS = 31;
const TIP = 58;
const HANDLE = 44;
const OUTLINE = 4;
const LABEL_FONT = 'bold 40px Arial, sans-serif';
const {PI, min, max, cos, sin, hypot} = Math;

// Clamp only the visible outline. An arrow pointing away from the frame
// shouldn't push the number farther away from the actual pose.
function fitAxis(position, length, direction, size) {
  const margin = max(DISC_RADIUS, -direction * TIP) + OUTLINE;
  const farMargin = max(DISC_RADIUS, direction * TIP) + OUTLINE;
  return max(margin * size, min(length - farMargin * size, position));
}

// One geometry for drawing and hit testing. Zoom changes the map beneath
// the badge, keeping the arrow and the disc equally easy to grab.
export function markerGeometry(pose, ppm = DEFAULT_PPM, other, zoom = 1) {
  const x = ppm * pose.x, y = H - ppm * pose.y;
  const angle = -pose.h * PI / 180;
  const gap = other ? ppm * hypot(pose.x - other.x, pose.y - other.y) : Infinity;
  const room = min(x, y, W - x, H - y, gap / 2);
  const size = min(1, max(.7, room * zoom / (TIP + OUTLINE))) / zoom;
  const dx = cos(angle), dy = sin(angle);
  const cx = fitAxis(x, W, dx, size), cy = fitAxis(y, H, dy, size);
  return {
    x: cx, y: cy, size, radius: DISC_RADIUS * size,
    arrow: {x: cx + HANDLE * size * dx, y: cy + HANDLE * size * dy}
  };
}

export function handle(...args) {
  return markerGeometry(...args).arrow;
}

function drawHeading(ctx, heading) {
  ctx.save();
  ctx.rotate(-heading * PI / 180);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(TIP, 0);
  ctx.lineTo(21, -22);
  ctx.lineTo(27, 0);
  ctx.lineTo(21, 22);
  ctx.closePath();
  stroke(ctx, black, OUTLINE * 2);
  fill(ctx, white);
  ctx.restore();
}

function drawNumber(ctx, number) {
  disc(ctx, 0, 0, DISC_RADIUS, black);
  disc(ctx, 0, 0, 26, white);
  disc(ctx, 0, 0, 25, '#dadada', 2);
  ctx.fillStyle = black;
  ctx.font = LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(String(number), 0, 14);
}

function drawBlocked(ctx) {
  disc(ctx, 21, -21, 13, black);
  disc(ctx, 21, -21, 12, white, 2);
  ctx.beginPath();
  line(ctx, 16, -26, 26, -16);
  line(ctx, 16, -16, 26, -26);
  stroke(ctx, white, 3.5);
}

export function endpoint(ctx, state, index) {
  const pose = state.poses[index];
  const {x, y, size} = markerGeometry(pose, state.ppm, state.poses[1 - index], state.view?.zoom);
  const landscape = state.view?.landscape ?? ctx.canvas.width > ctx.canvas.height;
  const blocked = state.blocked?.[index] && (index === 1 || !state.trip?.distance);

  halo(ctx, x, y, 52 * size, white);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  // The number covers the base of its arrow so the two share a clean edge.
  drawHeading(ctx, pose.h);
  if (landscape) ctx.rotate(-PI / 2);
  drawNumber(ctx, index + 1);
  if (blocked) drawBlocked(ctx);
  ctx.restore();
}
