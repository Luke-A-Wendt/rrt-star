// Spatial lookup for nearest-parent scoring and stroke intersection.

import { VIEW_WIDTH, VIEW_HEIGHT } from './settings.js';

// Stable IDs key both indexes. A swap on erase changes a single p.slots
// entry, never a bucket, link or incident edge of the surviving node.
// Each row fits in a single 32-bit occupancy word (30 columns).
const CELL_SIZE = 40;
// Include a final partial cell wherever the logical frame ends between bins.
const COLUMNS = Math.ceil(VIEW_WIDTH / CELL_SIZE);
const ROWS = Math.ceil(VIEW_HEIGHT / CELL_SIZE);
const CELL_COUNT = COLUMNS * ROWS;
const col = x => Math.min(COLUMNS - 1, Math.max(0, Math.floor(x / CELL_SIZE)));
const row = y => Math.min(ROWS - 1, Math.max(0, Math.floor(y / CELL_SIZE)));

function reset(tree) {
  const n = tree.p.capacity;
  const ints = k => new Int32Array(k).fill(-1);
  tree.index = {
    head: ints(CELL_COUNT),
    prev: ints(n),
    next: ints(n),
    bins: Array.from({
      length: CELL_COUNT
    }, () => new Set()),
    rect: new Float64Array(8 * n),
    stamps: new Uint32Array(n),
    epoch: 0,
    out: [],
    count: 0,
    active: Array(CELL_COUNT),
    occupied: new Uint32Array(ROWS),
    offset: ints(n),
    hx: new Float64Array(n),
    hy: new Float64Array(n)
  };
  tree.index.bytes = Object.values(tree.index).reduce((sum, a) => sum + (a.byteLength || 0), 0);
}

function put(tree, id, slot) {
  // Keep the all-pose links independent of component membership.
  const { head, prev, next } = tree.index;
  const k = col(tree.p.x[slot]) + COLUMNS * row(tree.p.y[slot]);
  const first = head[k];
  if (first >= 0) prev[first] = id;
  prev[id] = -1;
  next[id] = first;
  head[k] = id;
  const node = tree.nodes[id];
  tree.index.hx[id] = node.hx;
  tree.index.hy[id] = node.hy;
  if (tree.p.u[slot] >= 0) connected(tree, id, true);
}

// Connected IDs occupy the dense prefix of a per-cell list. On a cut or
// a graft, removal swaps one ID and changes at most one other offset.
function connected(tree, id, live) {
  const { active, offset, occupied } = tree.index;
  const at = offset[id];
  if (at >= 0 === live) return;
  const { p } = tree;
  const slot = p.slots[id];
  const i = col(p.x[slot]);
  const j = row(p.y[slot]);
  const k = j * COLUMNS + i;
  if (live) {
    tree.index.count++;
    const list = active[k] ??= [];
    offset[id] = list.length;
    list.push(id);
    occupied[j] |= 1 << i;
  } else {
    tree.index.count--;
    const list = active[k];
    const last = list.pop();
    if (last !== id) {
      list[at] = last;
      offset[last] = at;
    }
    if (!list.length) occupied[j] &= ~(1 << i);
    offset[id] = -1;
  }
}

function drop(tree, id, slot) {
  connected(tree, id, false);
  const { head, prev, next } = tree.index;
  const a = prev[id];
  const b = next[id];
  if (a >= 0) {
    next[a] = b;
  } else {
    head[col(tree.p.x[slot]) + COLUMNS * row(tree.p.y[slot])] = b;
  }
  if (b >= 0) prev[b] = a;
}

function edge(tree, id, incoming) {
  const bins = tree.index.bins;
  const old = tree.edges[id];
  if (old === incoming) return;
  if (old) {
    const offset = id * 8;
    const bounds = tree.index.rect;
    const left = bounds[offset];
    const top = bounds[offset + 1];
    const right = bounds[offset + 2];
    const bottom = bounds[offset + 3];
    for (let j = row(top); j <= row(bottom); j++) {
      for (let i = col(left); i <= col(right); i++) {
        bins[j * COLUMNS + i].delete(id);
      }
    }
  }
  tree.edges[id] = incoming;
  if (incoming) {
    const offset = id * 8;
    const bounds = tree.index.rect;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    const points = incoming.path;
    // Four separating axes give an octagonal broad phase. A point on a
    // polyline cannot exceed the componentwise extrema of its vertices.
    let minSum = Infinity;
    let maxSum = -Infinity;
    let minDiff = Infinity;
    let maxDiff = -Infinity;
    for (let j = 0; j < points.length; j += 2) {
      const x = points[j];
      const y = points[j + 1];
      const a = x + y;
      const d = x - y;
      if (x < left) left = x;
      if (y < top) top = y;
      if (x > right) right = x;
      if (y > bottom) bottom = y;
      if (a < minSum) minSum = a;
      if (a > maxSum) maxSum = a;
      if (d < minDiff) minDiff = d;
      if (d > maxDiff) maxDiff = d;
    }
    bounds[offset] = left;
    bounds[offset + 1] = top;
    bounds[offset + 2] = right;
    bounds[offset + 3] = bottom;
    bounds[offset + 4] = minSum;
    bounds[offset + 5] = minDiff;
    bounds[offset + 6] = maxSum;
    bounds[offset + 7] = maxDiff;
    for (let j = row(top); j <= row(bottom); j++) {
      for (let i = col(left); i <= col(right); i++) {
        bins[j * COLUMNS + i].add(id);
      }
    }
  }
}

// Collect once before mutating the topology. Subdivide a long swipe so
// diagonal cuts visit a narrow band instead of the full bounding rectangle.
function crossings(tree, lines) {
  const index = tree.index;
  const { bins, stamps, out, rect } = index;
  out.length = 0;
  if (index.epoch === 0xffffffff) {
    stamps.fill(0);
    index.epoch = 0;
  }
  const key = ++index.epoch;
  for (const {
    x,
    y,
    X,
    Y,
    radius = 14
  } of lines) {
    const dx = X - x;
    const dy = Y - y;
    const m = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / CELL_SIZE));
    const left = Math.min(x, X) - radius;
    const right = Math.max(x, X) + radius;
    const topBound = Math.min(y, Y) - radius;
    const bottomBound = Math.max(y, Y) + radius;
    // The x+y and x-y axes have norm sqrt(2). Round outward for tangencies.
    const d = radius * Math.SQRT2 + 1e-7;
    const minA = Math.min(x + y, X + Y) - d;
    const maxA = Math.max(x + y, X + Y) + d;
    const minD = Math.min(x - y, X - Y) - d;
    const maxD = Math.max(x - y, X - Y) + d;
    let a = x;
    let b = y;
    for (let t = 1; t <= m; t++) {
      const u = t === m ? X : x + dx * t / m;
      const node = t === m ? Y : y + dy * t / m;
      const l = col(Math.min(a, u) - radius);
      const r = col(Math.max(a, u) + radius);
      const top = row(Math.min(b, node) - radius);
      const bottom = row(Math.max(b, node) + radius);
      for (let j = top; j <= bottom; j++) {
        for (let i = l; i <= r; i++) {
          for (const id of bins[j * COLUMNS + i]) {
            if (stamps[id] === key) continue;
            const k = id * 8;
            if (rect[k] > right || rect[k + 2] < left || rect[k + 1] > bottomBound || rect[k + 3] < topBound) continue;
            if (rect[k + 4] > maxA || rect[k + 6] < minA || rect[k + 5] > maxD || rect[k + 7] < minD) continue;
            stamps[id] = key;
            out.push(id);
          }
        }
      }
      a = u;
      b = node;
    }
  }
  return out;
}

// Positions in the pool use screen Y. Headings use world Y.
function scan(tree, x, y, sig) {
  const p = tree.p;
  let best = Infinity;
  let pick = -1;
  for (let i = 0; i < p.n; i++) {
    const dx = x - p.x[i];
    const dy = p.y[i] - y;
    const d2 = dx * dx + dy * dy;
    if (d2 > best || p.u[i] < 0) continue;
    const node = tree.nodes[p.ids[i]];
    const score = d2 + 78 * (Math.sqrt(d2) - sig * (dx * node.hx + dy * node.hy)) + (node.gear && node.gear !== sig ? 720 : 0);
    if (score < best) {
      pick = i;
      best = score;
    }
  }
  return pick < 0 ? null : tree.nodes[p.ids[pick]];
}

function nearest(tree, x, y, sig) {
  const p = tree.p;
  if (p.n < 128) return scan(tree, x, y, sig);
  const { active, occupied, hx, hy } = tree.index;
  const c = col(x);
  const r = row(y);
  let best = Infinity;
  let pick = -1;
  // After rerooting, only a few poses may be connected. Consider all
  // occupied bins once instead of expanding through mostly empty rings.
  const sparse = tree.index.count <= 80;
  for (let radius = 0; radius < Math.max(COLUMNS, ROWS); radius++) {
    const l = c - radius;
    const h = c + radius;
    const t = r - radius;
    const b = r + radius;
    // The horizontal ring edges cover a span. Interior rows contribute
    // only the leftmost and rightmost cells, if both are in bounds.
    const span = (1 << Math.min(h, COLUMNS - 1) + 1) - 1 & -1 << Math.max(0, l);
    const ends = (l >= 0 ? 1 << l : 0) | (h < COLUMNS ? 1 << h : 0);
    for (let j = sparse ? 0 : Math.max(0, t); j <= (sparse ? ROWS - 1 : Math.min(b, ROWS - 1)); j++) {
      let cols = occupied[j] & (sparse ? -1 : j === t || j === b ? span : ends);
      if (!cols) continue;
      const ay = Math.max(0, j * CELL_SIZE - y, y - (j + 1) * CELL_SIZE);
      const y2 = ay * ay;
      while (cols) {
        const i = 31 - Math.clz32(cols);
        cols ^= 1 << i;
        const ax = Math.max(0, i * CELL_SIZE - x, x - (i + 1) * CELL_SIZE);
        if (ax * ax + y2 > best + 1e-8) continue;
        const list = active[j * COLUMNS + i];
        for (let a = 0; a < list.length; a++) {
          const id = list[a];
          const d = p.slots[id];
          const dx = x - p.x[d];
          const dy = p.y[d] - y;
          const d2 = dx * dx + dy * dy;
          if (d2 > best + 1e-8 || p.u[d] < 0) continue;
          const gear = p.kind[d];
          const score = d2 + 78 * (Math.sqrt(d2) - sig * (dx * hx[id] + dy * hy[id])) + (gear && gear !== sig ? 720 : 0);
          if (score < best || score === best && d < pick) {
            pick = d;
            best = score;
          }
        }
      }
    }
    // Every unvisited point is at least gap away. Alignment and shift
    // penalties are nonnegative. Include ties for deterministic dense order.
    const gap = Math.min(
      l > 0 ? x - l * CELL_SIZE : Infinity,
      h < COLUMNS - 1 ? (h + 1) * CELL_SIZE - x : Infinity,
      t > 0 ? y - t * CELL_SIZE : Infinity,
      b < ROWS - 1 ? (b + 1) * CELL_SIZE - y : Infinity,
    );
    if (sparse || gap === Infinity || gap * gap > best + 1e-8) break;
  }
  return pick < 0 ? null : tree.nodes[p.ids[pick]];
}

export const driveIndex = {
  reset,
  put,
  drop,
  connected,
  edge,
  crossings,
  scan,
  nearest
};
