// Standalone diagnostics for comparing nearest-parent implementations. Outside the page loop.

import { driveGpu } from './driveGpu.js';
import { driveIndex } from './driveIndex.js';

// Compare nearest-parent lookups on the same frozen dense order. Rebuild
// the index once outside the timed loop. No live IDs, RNG or GPU are changed.
const size = 28;
const rounds = 7;
const pause = () => new Promise(resolve => setTimeout(resolve, 0));

function freeze(state) {
  const src = state.p;
  const n = src.n;
  const p = {
    n,
    capacity: src.capacity,
    slots: src.slots.slice(),
    gen: src.gen.slice()
  };
  for (const k of ['x', 'y', 'vx', 'u', 'kind', 'ids']) {
    p[k] = src[k].slice(0, n);
  }
  const snap = {
    p,
    nodes: new Array(p.capacity)
  };
  driveIndex.reset(snap);
  for (let d = 0; d < n; d++) {
    const id = p.ids[d];
    const { hx, hy, gear } = state.nodes[id];
    snap.nodes[id] = {
      id,
      hx,
      hy,
      gear
    };
    driveIndex.put(snap, id, d);
  }
  return snap;
}

function batches() {
  let seed = 74271;
  const rand = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
  return Array.from({
    length: rounds + 1
  }, () => {
    const queries = new Float32Array(size * 4);
    for (let j = 0; j < queries.length; j += 4) {
      queries[j] = 45 + 1110 * rand();
      queries[j + 1] = 45 + 1590 * rand();
      queries[j + 2] = rand() < 0.155 ? -1 : 1;
    }
    return queries;
  });
}

function lookup(state, queries, search, ids) {
  for (let i = 0; i < size; i++) {
    ids[i] = search(state, queries[i * 4], queries[i * 4 + 1], queries[i * 4 + 2]).id;
  }
}

function cpuTime(state, queries, search, ids) {
  // Amortize a coarse clock over repeated batches. Bound each CPU slice.
  const start = performance.now();
  let ms = 0;
  let n = 0;
  do {
    lookup(state, queries, search, ids);
    n++;
    ms = performance.now() - start;
  } while (ms < 3 && n < 256);
  return ms / n;
}

function cost(state, queries, i, id) {
  const { p, nodes } = state;
  const d = p.slots[id];
  const v = nodes[id];
  if (!v || d < 0 || p.u[d] < 0) return Infinity;
  const dx = queries[i * 4] - p.x[d];
  const dy = p.y[d] - queries[i * 4 + 1];
  const sig = queries[i * 4 + 2];
  return dx * dx + dy * dy + 78 * (Math.hypot(dx, dy) - sig * (dx * v.hx + dy * v.hy)) + (v.gear && v.gear !== sig ? 720 : 0);
}

async function deviceTime(gpu, state, queries, expected) {
  const start = performance.now();
  if (!gpu.submit(state.p, queries, 0)) throw Error(gpu.reason || 'Dispatch unavailable.');
  await gpu.pending;
  const result = gpu.take(0);
  const ms = performance.now() - start;
  if (result?.count !== size) throw Error(gpu.reason || 'Incomplete GPU results.');
  for (let i = 0; i < size; i++) {
    const id = result.ids[i];
    const best = cost(state, queries, i, expected[i]);
    const score = cost(state, queries, i, id);
    if (!Number.isFinite(score) || state.p.gen[id] !== result.gens[i] || score > best + Math.max(0.01, best * 0.0001)) {
      throw Error('GPU winner failed the score check.');
    }
  }
  return ms;
}

const median = times => times.sort((a, b) => a - b)[rounds >> 1];
const ms = t => t > 0 ? t.toFixed(t < 0.1 ? 3 : 2) + ' ms' : 'below timer resolution';
const ratio = (scan, t) => t > 0 && scan > 0 ? ' (' + (scan / t).toFixed(2) + '×)' : '';

async function run(state, includeGpu, progress = () => {}, cancelled = () => false) {
  if (cancelled()) return '';
  if (!state?.p?.n || !state.live) return 'Wait for the tree to grow, then try again.';
  const snap = freeze(state);
  const points = batches();
  const scan = [];
  const index = [];
  const device = [];
  const ids = new Uint32Array(size);
  const expected = points.map(() => new Uint32Array(size));
  const prefix = snap.p.n.toLocaleString('en-US') + ' frozen nodes · ' + size + ' queries';
  progress(prefix + ' · Checking CPU lookups…');
  for (let k = 0; k < points.length; k++) {
    await pause();
    if (cancelled()) return '';
    const a = cpuTime(snap, points[k], driveIndex.scan, expected[k]);
    await pause();
    if (cancelled()) return '';
    const b = cpuTime(snap, points[k], driveIndex.nearest, ids);
    if (!ids.every((id, i) => id === expected[k][i])) return 'CPU index disagreed with the scan. Timings discarded.';
    if (k) {
      scan.push(a);
      index.push(b);
    }
  }
  const a = median(scan);
  const b = median(index);
  let report = prefix + ' · Median of ' + rounds + ' batches · Scan ' + ms(a) + ' · CPU index ' + ms(b) + ratio(a, b);
  if (!includeGpu) return report + ' · Ratios vs scan.';
  progress(prefix + ' · Checking WebGPU lookups…');
  const gpu = driveGpu.create();
  let timer;
  try {
    // Include submission, snapshot packing, transfers and readback, excluding
    // device initialization, compilation, the first warm-up and validation.
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('GPU check timed out.')), 15000);
    });
    await Promise.race([gpu.started, timeout]);
    if (gpu.status !== 'ready') throw Error(gpu.reason || 'WebGPU unavailable.');
    for (let k = 0; k < points.length; k++) {
      if (cancelled()) return '';
      const elapsed = await Promise.race([deviceTime(gpu, snap, points[k], expected[k]), timeout]);
      if (k) device.push(elapsed);
    }
    const t = median(device);
    // A zero batch interval means clock quantization compromises the ratio.
    report += ' · WebGPU incl. transfers ' + ms(t) + (device[0] > 0 ? ratio(a, t) : ' (coarse timer)');
  } catch (e) {
    report += ' · GPU skipped. ' + e.message;
  } finally {
    clearTimeout(timer);
    gpu.destroy();
  }
  return cancelled() ? '' : report + ' · Ratios vs scan.';
}

export const driveProbe = {
  run
};
