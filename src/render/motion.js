// Motion is drawn from the driver's recorded history. A standalone route
// preview has no driver and must reconstruct only the traveled prefix.
import {DEFAULT_PPM, VIEW_HEIGHT, SIMULATION, COSTS} from '../settings.js';
import {steering} from '../steering.js';
import {TrailStroke} from './trailStroke.js';
import {black, white, fill, halo, stroke} from './canvas.js';

const PREVIEW_METERS_PER_SECOND = SIMULATION.playbackRate / COSTS.forwardCost;
const ARROW_SCALE = 1.15;

function appendPreview(stroke, edges, point) {
  for (let i = 0; i <= point.index; i++) {
    const {path, sig} = edges[i];
    const segments = path.length / 2 - 1;
    const end = i === point.index ? Math.floor(point.fraction * segments) : segments;
    for (let j = 2; j <= 2 * end; j += 2) stroke.add(path[j], path[j + 1], sig);
  }
}

export function drawTrail(ctx, state, point, weight) {
  const {trip, best, ppm = DEFAULT_PPM} = state;
  const trail = trip?.trail;
  // Trip samples are in meters. Edge paths already contain canvas positions.
  const start = trail ? trail[0] : best.edges[0].path;
  const x = trail ? start.x * ppm : start[0];
  const y = trail ? VIEW_HEIGHT - start.y * ppm : start[1];
  ctx.save();
  const stroke = new TrailStroke(ctx, weight, x, y);
  if (trail) {
    for (let i = 1; i < trail.length; i++) {
      const sample = trail[i];
      stroke.add(sample.x * ppm, VIEW_HEIGHT - sample.y * ppm, sample.gear);
    }
  } else {
    appendPreview(stroke, best.edges, point);
  }
  // The driver may be between samples, even inside the last reverse edge.
  stroke.add(point.x, point.y, point.gear);
  stroke.flush();
  ctx.restore();
}

export function marker(state) {
  const {best} = state;
  if (state.trip) {
    // An edit can replace every future edge without moving the driver.
    const {x, y, h, gear} = state.trip.pose;
    const ppm = state.ppm ?? DEFAULT_PPM;
    return {x: x * ppm, y: VIEW_HEIGHT - y * ppm, h, gear, edge: best?.edges[0], index: 0, fraction: 0};
  }

  if (!best?.edges.length) return null;
  const total = best.forward + best.reverse;
  if (!(total > 0)) return null;
  const previewSpeed = PREVIEW_METERS_PER_SECOND * (state.scale ?? 1);
  const elapsed = state.playbackTime ?? (state.t - (state.pathStart ?? 0));
  const distance = (Math.max(0, elapsed) * previewSpeed) % total;
  return pointOnRoute(best, distance);
}

// Distance is unsigned in meters. The gear comes from the sampled edge.
export function pointOnRoute(best, distance) {
  for (let i = 0; i < best.edges.length; i++) {
    const edge = best.edges[i];
    if (distance >= edge.length && i < best.edges.length - 1) {
      distance -= edge.length;
      continue;
    }
    return onEdge(edge, i, Math.min(1, distance / edge.length));
  }
  return null;
}

function onEdge(edge, index, fraction) {
  const path = edge.path;
  const segments = path.length / 2 - 1;
  const position = fraction * segments;
  const segment = Math.min(segments - 1, Math.floor(position));
  const t = position - segment;
  const k = 2 * segment;
  const x = path[k] + t * (path[k + 2] - path[k]);
  const y = path[k + 1] + t * (path[k + 3] - path[k + 1]);
  return {x, y, h: steering.heading(edge, fraction), gear: edge.sig, edge, index, fraction};
}

export function drawDriver(ctx, point, zoom = 1) {
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.rotate(-point.h);
  // Keep the vehicle legible at the same scale across all map sizes.
  const size = ARROW_SCALE * (zoom > 1 ? 1.45 : 1) / zoom;
  ctx.scale(size, size);
  halo(ctx, 0, 0, 35, white);
  ctx.beginPath();
  ctx.moveTo(17, 0);
  ctx.lineTo(-12, -12);
  ctx.lineTo(-8, 0);
  ctx.lineTo(-12, 12);
  ctx.closePath();
  ctx.lineJoin = 'round';
  stroke(ctx, black, 10);
  stroke(ctx, white, 3);
  fill(ctx, white);
  ctx.restore();
}
