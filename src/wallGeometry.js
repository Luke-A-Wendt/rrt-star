// Rectangle operations used by the optional wall editor.

import { BASE_WIDTH, BASE_HEIGHT } from './settings.js';
import { pitch, thickness } from './driveMaps.js';
import { wallRect } from './metricWalls.js';

// Rectangles are [left, bottom, width, height] in metres. Only the board
// dimensions change with zoom. The wall size and clearance stay fixed.
const { abs, min, max, hypot, round, floor } = Math;
const eps = 1e-8;
const clamp = (v, l, r) => max(l, min(v, r));
const low = 0.56;
const high = (a, scale) => (a ? BASE_HEIGHT : BASE_WIDTH) * scale - low;
const far = (r, a) => r[a] + r[a + 2];
const gap = (r, q, a) => max(r[a] - far(q, a), q[a] - far(r, a));
// A large maze can have thousands of segments. Index the most recent
// immutable snapshot for picking, snapping, groups and joint previews.
let index;

function nearby(walls, r, tol = 0) {
  if (walls.length < 160) return walls.keys();
  if (index?.walls !== walls) {
    const bins = new Map();
    for (let i = 0; i < walls.length; i++) {
      const a = walls[i];
      const right = floor(far(a, 0) / pitch);
      const top = floor(far(a, 1) / pitch);
      for (let y = floor(a[1] / pitch); y <= top; y++) {
        for (let x = floor(a[0] / pitch); x <= right; x++) {
          const k = y * 1024 + x;
          if (!bins.has(k)) bins.set(k, []);
          bins.get(k).push(i);
        }
      }
    }
    index = {
      walls,
      bins
    };
  }
  const ids = new Set();
  const right = floor((far(r, 0) + tol + eps) / pitch);
  const top = floor((far(r, 1) + tol + eps) / pitch);
  for (let y = floor((r[1] - tol - eps) / pitch); y <= top; y++) {
    for (let x = floor((r[0] - tol - eps) / pitch); x <= right; x++) {
      const list = index.bins.get(y * 1024 + x);
      if (list) for (const i of list) {
        ids.add(i);
      }
    }
  }
  return [...ids].sort((a, b) => a - b);
}

function pick(walls, x, y, tol = 0, preferredIndices = []) {
  const selected = new Set(preferredIndices);
  let id = -1;
  let nearest = Infinity;
  // Later rectangles are painted on top. A selected wall wins ties at joints.
  for (const i of nearby(walls, [x, y, 0, 0], tol)) {
    const r = walls[i];
    const d = hypot(max(r[0] - x, x - far(r, 0), 0), max(r[1] - y, y - far(r, 1), 0));
    if (d > tol || d > nearest || d === nearest && selected.has(id) && !selected.has(i)) continue;
    id = i;
    nearest = d;
  }
  return id;
}

function group(walls, i) {
  if (!walls[i]) return [];
  const found = new Set([i]);
  for (const j of found) {
    const r = walls[j];
    for (const k of nearby(walls, r)) {
      if (!found.has(k) && gap(r, walls[k], 0) <= eps && gap(r, walls[k], 1) <= eps) found.add(k);
    }
  }
  return [...found];
}

// Find the smallest permitted translation on one axis. A far-away collinear
// wall should never pull the selection. Favor contact over a shared corner.
function magnet(walls, moving, a, tol, lo, hi, end, align = false, skip) {
  if (!(tol > 0)) return 0;
  let delta = 0;
  let best = Infinity;
  let flush = false;
  for (const r of moving) {
    for (const i of nearby(walls, r, tol)) {
      if (skip?.has(i)) continue;
      const q = walls[i];
      if (gap(r, q, 1 - a) > tol + eps) continue;
      for (let side = end ?? 0; side <= (end ?? 1); side++) {
        const p = side ? far(r, a) : r[a];
        for (let target = 0; target <= 1; target++) {
          const d = (target ? far(q, a) : q[a]) - p;
          const m = abs(d);
          const touch = align || gap(r, q, 1 - a) >= -eps ? side === target : side !== target;
          if (d < lo - eps || d > hi + eps || m > tol + eps) continue;
          if (m < best - eps || abs(m - best) < eps && touch && !flush) {
            delta = d;
            best = m;
            flush = touch;
          }
        }
      }
    }
  }
  return clamp(delta, lo, hi);
}

function move(walls, indices, dx, dy, scale, snapDistance) {
  const selected = new Set(indices);
  const moving = [];
  const result = walls.map((r, i) => {
    if (!selected.has(i)) return r;
    const copy = r.slice();
    moving.push(copy);
    return copy;
  });
  if (!moving.length) return result;
  // Clamp and snap the whole selection once. No joint can stretch or shear.
  const shift = [dx, dy];
  const lo = [];
  const hi = [];
  for (let a = 0; a < 2; a++) {
    lo[a] = min(0, low - min(...moving.map(r => r[a])));
    hi[a] = max(0, high(a, scale) - max(...moving.map(r => far(r, a))));
    shift[a] = clamp(shift[a], lo[a], hi[a]);
    for (const r of moving) {
      r[a] += shift[a];
    }
  }
  for (let a = 0; a < 2; a++) {
    const d = magnet(walls, moving, a, snapDistance, lo[a] - shift[a], hi[a] - shift[a], undefined, false, selected);
    for (const r of moving) {
      r[a] += d;
    }
  }
  return result;
}

function adjust(walls, r, a, end, coordinate, scale, tol, skip) {
  const length = min(r[a + 2], max(1, r[3 - a] + 0.1));
  const l = end ? r[a] + length : min(low, r[a]);
  const h = end ? max(high(a, scale), far(r, a)) : far(r, a) - length;
  const p = clamp(coordinate, l, h);
  const other = end ? r[a] : far(r, a);
  const set = v => {
    r[a] = end ? other : v;
    r[a + 2] = abs(v - other);
  };
  set(p);
  set(p + magnet(walls, [r], a, tol, l - p, h - p, end, false, skip));
}

function resize(walls, index, end, x, y, scale, snapDistance) {
  const r = walls[index].slice();
  const a = +(r[3] > r[2]);
  adjust(walls, r, a, end, a ? y : x, scale, snapDistance, new Set([index]));
  return r;
}

// A tap near a grid line fills one face, including the two end mounts.
// Dragging freely between lines still supports walls of arbitrary length.
function segment(x, y, scale, tol) {
  const nearest = value => round(round(value / pitch) * pitch);
  const X = nearest(x), Y = nearest(y);
  const vertical = abs(x - X) < abs(y - Y);
  const across = vertical ? X : Y;
  const board = { width: BASE_WIDTH * scale, height: BASE_HEIGHT * scale };
  if (abs(across - (vertical ? x : y)) > tol ||
      across < low || across > high(vertical ? 0 : 1, scale)) return null;
  const cell = floor((vertical ? y : x) / pitch);
  const start = round(cell * pitch), end = round((cell + 1) * pitch);
  const rect = vertical ? wallRect(board, X, start, X, end) : wallRect(board, start, Y, end, Y);
  return rect[vertical ? 3 : 2] > 1 ? rect : null;
}

function draw(walls, x, y, X, Y, scale, snapDistance) {
  const start = [x, y];
  const stop = [X, Y];
  const tap = hypot(X - x, Y - y) < 0.12;
  if (tap && snapDistance) {
    const face = segment(x, y, scale, snapDistance);
    if (face) return face;
  }
  const a = +(!tap && abs(Y - y) > abs(X - x));
  const b = 1 - a;
  const r = [];
  const from = clamp(start[a], low, high(a, scale));
  const to = clamp(stop[a], low, high(a, scale));
  const length = tap ? pitch + thickness : max(1, abs(to - from));
  r[a + 2] = length;
  r[b + 2] = thickness;
  const first = tap ? x - length / 2 : start[a] < stop[a] ? from : from - length;
  r[a] = clamp(first, low, high(a, scale) - r[a + 2]);
  r[b] = clamp(start[b] - r[b + 2] / 2, low, high(b, scale) - r[b + 2]);
  r[b] += magnet(walls, [r], b, snapDistance, low - r[b], high(b, scale) - far(r, b), undefined, true);
  // Each end may connect to a different neighbor, unlike a rigid move.
  adjust(walls, r, a, 0, r[a], scale, snapDistance);
  adjust(walls, r, a, 1, far(r, a), scale, snapDistance);
  return r;
}

function garage(walls, x, y, scale, snapDistance) {
  const w = 5;
  const h = 4.5;
  const t = thickness;
  const l = clamp(x - w / 2, low, high(0, scale) - w);
  const b = clamp(y - h / 2, low, high(1, scale) - h);
  const rs = [[l, b + h - t, w, t], [l, b, t, h - t], [l + w - t, b, t, h - t]];
  for (let a = 0; a < 2; a++) {
    const start = a ? b : l;
    const stop = start + (a ? h : w);
    const d = magnet(walls, rs, a, snapDistance, low - start, high(a, scale) - stop);
    for (const r of rs) {
      r[a] += d;
    }
  }
  return rs;
}

export const wallGeometry = {
  pick,
  group,
  move,
  draw,
  garage,
  resize,
  nearby,
  segment
};
