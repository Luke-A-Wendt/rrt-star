// All three traces share one horizontal scale. Coordinates here are CSS
// pixels, independent of the map orientation and canvas backing density.
import { LIMITS, VIEW_WIDTH } from '../settings.js';
import { background, blueInk, orangeInk, white } from './canvas.js';
import { PLOT_INK, TrailStroke } from './trailStroke.js';

const INK = {
  background, field: '#171717', grid: '#313131', axis: '#595959',
  text: white, muted: '#c4c4c4', limit: orangeInk, trace: blueInk,
};
const MONO = 'Plex, ui-monospace, monospace';
const SANS = 'Manrope, Arial, sans-serif';

export function chartArea(width) {
  // Leave room outside the tick labels as well as the plot itself.
  const inset = Math.min(20, Math.round(width / 45));
  const left = inset + (width < 460 ? 57 : 66);
  const right = width - inset - (width < 460 ? 22 : 30);
  return { left, right, width: right - left };
}

// Include a sample just outside each visible edge so the clipped path
// crosses the viewport boundary continuously as the distance advances.
function lowerBound(samples, s) {
  let lo = 0, hi = samples.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (samples[mid].s < s) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function chartWindow(history, span, reviewStart) {
  const { samples, distance } = history;
  const first = samples[0].s;
  const latest = Math.max(first, distance - span);
  const start = Math.min(latest, Math.max(first, reviewStart ?? latest));
  const end = start + span;
  const from = Math.max(0, lowerBound(samples, start) - 1);
  const to = lowerBound(samples, end) + 1;
  return { start, end, span, first, latest, from, points: samples.slice(from, to) };
}

// If the slider is tightened mid-drive, keep the prior values in view
// while drawing the new limits at their true heights.
export function chartTracks(points, a, b, clearance = LIMITS.wallClearance) {
  let peak = a, ratePeak = b, farthest = 0;
  for (const point of points) {
    peak = Math.max(peak, Math.abs(point.k));
    ratePeak = Math.max(ratePeak, Math.abs(point.rate));
    farthest = Math.max(farthest, point.d);
  }
  const extent = value => 2 ** Math.ceil(Math.log2(value));
  return [
    { key: 'k', title: 'Curvature', unit: '1/m', top: extent(peak), limits: [-a, a] },
    { key: 'rate', title: 'Curvature rate', unit: '1/m²', top: extent(ratePeak), limits: [-b, b] },
    // Clearance has a lower constraint only. The neutral upper tick is a scale mark.
    { key: 'd', title: 'Wall clearance', unit: 'm', top: Math.max(4, Math.ceil(farthest)), limits: [clearance] },
  ];
}

function line(ctx, x, y, x2, y2, ink) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1;
  ctx.stroke();
}

// Keep a reverse dash attached to the same point on the curve when the
// window scrolls. Cache the length already scrolled off the left edge so
// each live frame only has to measure the newly hidden segments.
const reverseLengths = new WeakMap();

function reversePrefix(samples, from, key, xScale, yScale) {
  if (!from || !(samples[from + 1]?.gear < 0)) return 0;
  let cache = reverseLengths.get(samples);
  if (!cache) {
    cache = {};
    reverseLengths.set(samples, cache);
  }
  const last = cache[key];
  let length = 0;
  for (let i = from; i > 0 && samples[i].gear < 0; i--) {
    const point = samples[i], previous = samples[i - 1];
    if (point === last?.point && xScale === last.xScale && yScale === last.yScale) {
      length += last.length;
      break;
    }
    length += Math.hypot((point.s - previous.s) * xScale, (point[key] - previous[key]) * yScale);
  }
  cache[key] = { point: samples[from], length, xScale, yScale };
  return length;
}

function drawTrace(ctx, key, positions, y, yScale, zero) {
  const { points, x, samples, from, xScale, weight } = positions;
  const first = points[0];
  // Shade the whole trace before drawing individual solid or dashed runs.
  ctx.beginPath();
  ctx.moveTo(x(first.s), zero);
  for (const point of points) ctx.lineTo(x(point.s), y(point[key]));
  ctx.lineTo(x(points.at(-1).s), zero);
  ctx.closePath();
  ctx.fillStyle = '#ffffff0d';
  ctx.fill();

  const offset = reversePrefix(samples, from, key, xScale, yScale);
  const pen = new TrailStroke(ctx, weight, x(first.s), y(first[key]), PLOT_INK, offset);
  for (let i = 1; i < points.length; i++) {
    const point = points[i];
    pen.add(x(point.s), y(point[key]), point.gear < 0 ? -1 : 1);
  }
  pen.flush();
}

function drawTrack(ctx, track, box, positions) {
  const { top, bottom, left, right, compact, short, titleY } = box;
  const { ticks, x, head, weight } = positions;
  const signed = track.limits.length === 2;
  const zero = signed ? (top + bottom) / 2 : bottom;
  const padding = Math.min(10, Math.max(3, (bottom - top) * 0.08));
  const yScale = (zero - top - padding) / track.top;
  const y = value => zero - yScale * value;

  ctx.textAlign = 'left';
  ctx.font = '700 ' + (short ? 12 : compact ? 13 : 14) + 'px ' + SANS;
  ctx.fillStyle = INK.text;
  ctx.fillText(track.title, left, titleY);
  const unitX = left + ctx.measureText(track.title).width + 8;
  ctx.font = (compact ? 12 : 13) + 'px ' + MONO;
  ctx.fillStyle = INK.muted;
  ctx.fillText(track.unit, unitX, titleY);

  ctx.fillStyle = INK.field;
  ctx.fillRect(left, top, right - left, bottom - top);
  for (const tick of ticks) line(ctx, x(tick), top, x(tick), bottom, INK.grid);
  line(ctx, left, zero, right, zero, INK.axis);
  ctx.textAlign = 'right';
  ctx.fillStyle = INK.muted;
  const bound = track.limits.at(-1);
  if (signed && zero - y(bound) > 14) ctx.fillText('0', left - 8, zero);
  if (y(bound) - y(track.top) > 15) {
    ctx.fillText(String(track.top), left - 8, y(track.top));
    if (signed) ctx.fillText('−' + track.top, left - 8, y(-track.top));
  }

  ctx.setLineDash([5, 5]);
  for (const limit of track.limits) {
    const level = y(limit);
    line(ctx, left, level, right, level, INK.limit);
    const label = (limit < 0 ? '−' : signed ? '+' : '') + Math.abs(limit);
    // Keep both labels readable even if the two new limits sit close to zero.
    const labelY = signed && Math.abs(level - zero) < 8 ? zero - Math.sign(limit) * 8 : level;
    ctx.fillStyle = INK.limit;
    ctx.fillText(label, left - 8, labelY);
  }
  ctx.setLineDash([]);

  // A flat reference line and common cursor make a turn and its clearance
  // easy to compare. Clip the trace only, leaving the latest dot fully visible.
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, bottom - top);
  ctx.clip();
  if (head) line(ctx, x(head.s), top, x(head.s), bottom, '#ffffff66');
  drawTrace(ctx, track.key, positions, y, yScale, zero);
  ctx.restore();
  if (head) {
    const value = head[track.key];
    const outside = signed ? Math.abs(value) >= bound : value <= bound;
    ctx.beginPath();
    ctx.arc(x(head.s), y(value), Math.max(3.6, 6 * weight), 0, Math.PI * 2);
    ctx.fillStyle = outside ? INK.limit : INK.trace;
    ctx.fill();
    ctx.strokeStyle = white;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

export function drawPathChart(ctx, width, height, view, history) {
  const area = chartArea(width);
  const { start, end, span, points } = view;
  const compact = height < 320 || width < 460;
  // Give each title the same breathing room above it. On short screens
  // reduce the gaps first, keeping all three traces and the axis visible.
  const short = height < 188;
  const gap = Math.max(3, Math.min(24, Math.round((height - 100) / 22)));
  const titleHeight = short ? 17 : height < 290 ? 21 : compact ? 25 : 30;
  const axisHeight = short ? 31 : height < 290 ? 35 : compact ? 43 : 51;
  const axisTop = height - gap - axisHeight;
  const band = axisTop / 3;
  const xScale = area.width / span;
  const x = s => area.left + xScale * (s - start);
  const step = span / (area.width < 470 ? 4 : 8);
  const ticks = [];
  for (let s = Math.ceil(start / step) * step; s <= end; s += step) ticks.push(s);
  const head = view.start === view.latest ? history.samples.at(-1) : null;
  ctx.fillStyle = INK.background;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'middle';
  // The two panes have equal CSS dimensions. The ego view cancels the
  // map zoom on its trail, leaving this same scale on every course.
  const weight = Math.min(width, height) / VIEW_WIDTH;
  const positions = { ticks, x, xScale, points, head, weight, from: view.from, samples: history.samples };
  const tracks = chartTracks(points, history.a, history.b, history.minimumGap);
  tracks.forEach((track, i) => {
    const top = i * band + gap + titleHeight;
    const titleY = top - titleHeight / 2;
    const bottom = (i + 1) * band;
    drawTrack(ctx, track, { ...area, top, bottom, titleY, compact, short }, positions);
  });

  const row = axisTop + axisHeight * 0.3;
  ctx.textAlign = 'center';
  ctx.fillStyle = INK.muted;
  ctx.font = (compact ? 12 : 13) + 'px ' + MONO;
  const last = head ? head.s.toFixed(1) : '';
  const headRadius = ctx.measureText(last).width / 2;
  const headX = head && Math.min(x(head.s), width - headRadius - 6);
  for (const tick of ticks) {
    const px = x(tick);
    const label = String(tick);
    if (!head || Math.abs(px - headX) > ctx.measureText(label).width / 2 + headRadius + 6) {
      ctx.fillText(label, px, row);
    }
  }
  if (head) {
    ctx.fillStyle = INK.trace;
    ctx.fillText(last, headX, row);
  }
  ctx.font = '700 ' + (compact ? 12 : 14) + 'px ' + SANS;
  ctx.fillStyle = INK.text;
  ctx.fillText('Distance traveled (m)', (area.left + area.right) / 2, axisTop + axisHeight * 0.76);
}
