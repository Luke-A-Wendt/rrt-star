// Local RRT* queries and repair. The two query buffers belong to the tree
// and are reused across samples. Their contents are valid for one query.

import { SEARCH } from '../settings.js';
import { steering } from '../steering.js';
import { intersectsCut, distance } from './geometry.js';
import { weightedLength, arrivalCost } from './routes.js';
import { graftBranch, rewireNode } from './topology.js';

const { min, max, abs, floor, sqrt } = Math;
const { wrap, signCost, connect } = steering;

export function findNeighbours(tree, pose) {
  const out = tree.nearby;
  out.length = 0;
  const x = pose.x;
  const y = pose.y;
  const w = tree.cellWidth;
  const n = tree.p.n;
  // Preserve the original radius up to the reference density. Reduce area at higher
  // densities so an extension need not visit ever more distant candidates.
  const radius = tree.stride * (5.7 - 1.8 * min(n / SEARCH.fullDensityNodes, 1)) * sqrt(min(1, SEARCH.fullDensityNodes / n));
  const il = max(0, floor((x - radius) / w));
  const ir = min(tree.cols - 1, floor((x + radius) / w));
  const jb = max(0, floor((y - radius) / w));
  const jt = min(tree.rows - 1, floor((y + radius) / w));
  const { xs, ys, cells } = tree;
  const radiusSquared = radius * radius;
  for (let j = jb; j <= jt; j++) {
    const dy = max(0, j * w - y, y - (j + 1) * w);
    const rx2 = radiusSquared - dy * dy;
    for (let i = il; i <= ir; i++) {
      const dx = max(0, i * w - x, x - (i + 1) * w);
      if (dx * dx > rx2 + 1e-9) continue;
      const list = cells[j * tree.cols + i];
      for (let k = 0; k < list.length; k++) {
        const id = list[k];
        const a = xs[id] - x;
        const b = ys[id] - y;
        const distanceSquared = a * a + b * b;
        if (distanceSquared > radiusSquared) continue;
        if (distanceSquared < 0.027) {
          const node = tree.nodes[id];
          if (node.live && node.gear === pose.gear && abs(wrap(node.h - pose.h)) < 0.19 && abs(node.k - pose.k) < 0.24) return null;
        }
        if (distanceSquared > 0.035) out.push(id);
      }
    }
  }
  return out;
}

export function connectWithinBudget(tree, from, to, gear, budget) {
  if (tree.forwardStart && from === tree.root && gear < 0) return null;
  const separation = sqrt((from.x - to.x) ** 2 + (from.y - to.y) ** 2);
  const fixed = from.cost + (from.gear && from.gear !== gear ? tree.shift : 0);
  const maxLength = (budget - fixed) / signCost(gear, tree);
  if (separation >= maxLength - 1e-6 || separation < 0.22) return null;
  const dx = gear * (to.x - from.x) / separation;
  const dy = gear * (to.y - from.y) / separation;
  if (dx * from.hx + dy * from.hy < -0.28 || dx * to.hx + dy * to.hy < -0.28) return null;
  const edge = connect(tree, from, to, gear, maxLength, maxLength);
  return edge && weightedLength(tree, edge) < maxLength && !intersectsCut(tree, edge) ? edge : null;
}

// Local bridges may enter a detached tree at any node. Both traversal
// directions respect the same signed-distance dynamics.
export function bridgeDetachedBranch(tree, from, nearby, limit) {
  const count = nearby.length;
  if (!count) return;
  let start = floor(tree.rand() * count);
  let tested = 0;
  let choice;
  let best = Infinity;
  for (let i = 0; i < count && tested < limit; i++) {
    const id = nearby[(start + i) % count];
    if (tree.attached[id]) continue;
    const node = tree.nodes[id];
    if (distance(node, from) > 6 * tree.stride) continue;
    tested++;
    for (const gear of [1, -1]) {
      const edge = connectWithinBudget(tree, from, node, gear, best);
      if (!edge) continue;
      const price = arrivalCost(tree, from, edge);
      if (price < best) {
        best = price;
        choice = {
          v: node,
          edge
        };
      }
    }
  }
  if (choice) graftBranch(tree, choice.v, from, choice.edge);
}

export function repairBranches(tree) {
  if (tree.live === tree.p.n || tree.t < tree.joinAfter) return;
  // Cycle through the pool even when full, testing the frontier on both sides.
  for (let i = 0; i < 5 && tree.live < tree.p.n; i++) {
    const id = tree.p.ids[tree.repairIndex++ % tree.p.n];
    const node = tree.nodes[id];
    if (node.live && i > 0) continue;
    const other = neighborsForRepair(tree, node);
    if (node.live) {
      bridgeDetachedBranch(tree, node, other, 12);
    } else if (other.length) {
      let best = Infinity;
      let parent;
      let bestEdge;
      const j0 = floor(tree.rand() * other.length);
      for (let j = 0; j < min(other.length, 10); j++) {
        const u = tree.nodes[other[(j + j0) % other.length]];
        for (const sig of [1, -1]) {
          const edge = connectWithinBudget(tree, u, node, sig, best);
          if (edge) {
            best = arrivalCost(tree, u, edge);
            bestEdge = edge;
            parent = u;
          }
        }
      }
      if (bestEdge) graftBranch(tree, node, parent, bestEdge);
    }
  }
}

function neighborsForRepair(tree, node, connected = false) {
  const out = tree.local;
  out.length = 0;
  const { xs, ys, attached, cells, cols, rows, cellWidth: w } = tree;
  const want = Number(connected || !node.live);
  const x = node.x;
  const y = node.y;
  const r = 6 * tree.stride;
  const r2 = r * r;
  const first = max(0, floor((x - r) / w));
  const last = min(cols - 1, floor((x + r) / w));
  const top = min(rows - 1, floor((y + r) / w));
  for (let j = max(0, floor((y - r) / w)); j <= top; j++) {
    const dy = max(0, j * w - y, y - (j + 1) * w);
    const rx = r2 - dy * dy;
    for (let i = first; i <= last; i++) {
      const bin = j * cols + i;
      const list = cells[bin];
      // A component may be detached but still occupy hundreds of nearby
      // slots. Skip a bin outright when no link can cross the cut here.
      if (want ? tree.connected[bin] === 0 : tree.connected[bin] === list.length) continue;
      const dx = max(0, i * w - x, x - (i + 1) * w);
      if (dx * dx > rx + 1e-9) continue;
      for (let k = 0; k < list.length; k++) {
        const id = list[k];
        if (attached[id] === want && (xs[id] - x) ** 2 + (ys[id] - y) ** 2 < r2) out.push(id);
      }
    }
  }
  return out;
}

// Rewiring a retained pose does not require another sample. Test the
// forward and reverse alternatives against its exact heading and curvature.
// Preserve the incoming gear unless the saving exceeds a full shift.
export function improveConnections(tree) {
  for (let j = 0; j < 4; j++) {
    const node = tree.relax.pop() || tree.nodes[tree.p.ids[tree.walk++ % tree.p.n]];
    if (!node.live || tree.nodes[node.id] !== node || node === tree.root) continue;
    let best = node.cost;
    let parent;
    let edge;
    const cycle = tree.frame * 37 + j * 13;
    const near = neighborsForRepair(tree, node, true);
    for (let i = 0; i < min(near.length, 16); i++) {
      const u = tree.nodes[near[(cycle + i) % near.length]];
      if (u === node || u.cost >= best) continue;
      for (const sig of [1, -1]) {
        const penalty = sig === node.gear ? 0 : tree.shift;
        const e = connectWithinBudget(tree, u, node, sig, best - penalty);
        if (!e) continue;
        best = arrivalCost(tree, u, e) + penalty;
        parent = u;
        edge = e;
      }
    }
    if (edge) rewireNode(tree, node, parent, edge);
  }
}
