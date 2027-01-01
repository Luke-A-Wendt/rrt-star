import {defaultPlayback} from '../driveMaps.js';
import {DEFAULT_PPM, VIEW_HEIGHT, COSTS} from '../settings.js';
import {steering} from '../steering.js';
import {DRIVEN_INK, PLANNED_INK, TrailStroke} from './trailStroke.js';

function mapPen(ctx, {view, scale = 1}, x, y, ink) {
  const weight = view?.focus ? 1 / view.zoom : Math.min(1, 10 / scale);
  return new TrailStroke(ctx, weight * ink.weight, x, y, ink);
}

// The live planner trims the first edge at the driver. A looping preview
// keeps the full route, so start at the next sample beyond its marker.
export function drawOptimalPath(ctx, state, point) {
  if (!point?.edge || state.invalid || state.trip?.arrived) return;
  const {edges} = state.best;
  ctx.save();
  const pen = mapPen(ctx, state, point.x, point.y, PLANNED_INK);
  for (let i = point.index; i < edges.length; i++) {
    const {path, sig} = edges[i];
    const segments = path.length / 2 - 1;
    const start = i === point.index ? Math.floor(point.fraction * segments) : 0;
    for (let j = 2 * (start + 1); j < path.length; j += 2) {
      pen.add(path[j], path[j + 1], sig);
    }
  }
  pen.flush();
  ctx.restore();
}

// The recorded trail spans every completed leg and ends at the driver's
// reference point. A plan can be replaced without changing any of it.
export function drawDrivenPath(ctx, state) {
  const trail = state.trip?.trail;
  if (!trail || trail.length < 2) return;
  const {ppm = DEFAULT_PPM} = state;
  const start = trail[0];
  ctx.save();
  const pen = mapPen(ctx, state, start.x * ppm, VIEW_HEIGHT - start.y * ppm, DRIVEN_INK);
  for (let i = 1; i < trail.length; i++) {
    const {x, y, gear} = trail[i];
    pen.add(x * ppm, VIEW_HEIGHT - y * ppm, gear);
  }
  pen.flush();
  ctx.restore();
}

export function marker(state) {
  const {best} = state;
  if (state.trip) {
    // An edit can replace every future edge without moving the driver.
    const {pose, rate, signedDistance} = state.trip;
    const {x, y, h, k, gear} = pose;
    const ppm = state.ppm ?? DEFAULT_PPM;
    return {
      x: x * ppm, y: VIEW_HEIGHT - y * ppm, h, k, rate, gear, signedDistance,
      edge: best?.edges[0], index: 0, fraction: 0,
    };
  }

  if (!best?.edges.length) return null;
  const total = best.forward + best.reverse;
  if (!(total > 0)) return null;
  const previewSpeed = defaultPlayback(state.map) / COSTS.forwardCost;
  const elapsed = state.playbackTime ?? (state.t - (state.pathStart ?? 0));
  const distance = (Math.max(0, elapsed) * previewSpeed) % total;
  return pointOnRoute(best, distance);
}

// Preview playback advances by unsigned distance. Signed travel counts
// forward metres positively and reverse metres negatively.
export function pointOnRoute(best, distance) {
  let signedDistance = 0;
  for (let i = 0; i < best.edges.length; i++) {
    const edge = best.edges[i];
    if (distance >= edge.length && i < best.edges.length - 1) {
      signedDistance += edge.sig * edge.length;
      distance -= edge.length;
      continue;
    }
    const remaining = Math.min(distance, edge.length);
    return onEdge(edge, i, edge.length ? remaining / edge.length : 1, signedDistance + edge.sig * remaining);
  }
  return null;
}

function onEdge(edge, index, fraction, signedDistance) {
  const path = edge.path;
  const segments = path.length / 2 - 1;
  const position = fraction * segments;
  const segment = Math.min(segments - 1, Math.floor(position));
  const t = position - segment;
  const k = 2 * segment;
  const x = path[k] + t * (path[k + 2] - path[k]);
  const y = path[k + 1] + t * (path[k + 3] - path[k + 1]);
  return {
    x, y, h: steering.heading(edge, fraction), k: steering.curvature(edge, fraction),
    rate: steering.rate(edge, fraction), gear: edge.sig, edge, index, fraction, signedDistance,
  };
}
