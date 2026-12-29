// Manage the active tips of each tree and match them across the two frontiers.

import { steering } from './steering.js';

// The pose pool moves dense slots independently of the topology. Keep a
// second dense prefix of leaf IDs, with connected leaves first. A cut or
// graft changes only membership at the partition boundary. The root can
// enter this index when childless, but is never a pruning candidate.
function reset(tree) {
  const capacity = tree.p.capacity;
  const ids = new Uint32Array(capacity);
  const slots = new Int32Array(capacity).fill(-1);
  tree.leaves = {
    ids,
    slots,
    n: 0,
    cursor: 0,
    connected: 0,
    seed: tree.backward ? 0x7bc206e3 : 0x393aca91
  };
  if (tree.index) tree.index.bytes += ids.byteLength + slots.byteLength;
}

function swap(leaves, a, b) {
  if (a === b) return;
  const { ids, slots } = leaves;
  const x = ids[a];
  const y = ids[b];
  ids[b] = x;
  slots[x] = b;
  ids[a] = y;
  slots[y] = a;
}

function drop(tree, node) {
  const leaves = tree.leaves;
  const id = node.id;
  let d = leaves.slots[id];
  if (d < 0 || tree.nodes[id] !== node) return;
  // Fill a gap in the connected prefix first. Then fill the gap in the
  // detached suffix from the last slot, which is valid even for zero gaps.
  if (d < leaves.connected) {
    swap(leaves, d, --leaves.connected);
    d = leaves.connected;
  }
  swap(leaves, d, --leaves.n);
  leaves.slots[id] = -1;
}

function track(tree, node) {
  if (tree.nodes[node.id] !== node) return;
  if (node.children.size) {
    drop(tree, node);
    return;
  }
  const leaves = tree.leaves;
  const id = node.id;
  let d = leaves.slots[id];
  if (d < 0) {
    d = leaves.n++;
    leaves.ids[d] = id;
    leaves.slots[id] = d;
  }
  if (node.live) {
    if (d >= leaves.connected) swap(leaves, d, leaves.connected++);
  } else if (d < leaves.connected) {
    swap(leaves, d, --leaves.connected);
  }
}

// The goal-side tree faces the other way. In physical travel order its
// heading gains π and its signed curvature changes sign. Divide each
// mismatch by its steering limit to express both in metres of travel.
function gap2(tree, node, candidate) {
  const dx = node.x - candidate.x;
  const dy = node.y - candidate.y;
  const headingDistance = steering.wrap(node.h - candidate.h - Math.PI) / tree.a;
  const curvatureDistance = (node.k + candidate.k) / tree.b;
  return dx * dx + dy * dy + headingDistance * headingDistance + curvatureDistance * curvatureDistance;
}

// Exact nearest connected leaf in the other tree. Bridge proposals can
// also ask for a short ordered list, since the nearest pair may be blocked.
// Only this query owns the result. Live membership changes on every rewire.
function nearest(other, node, list) {
  const leaves = other.leaves;
  let pick = null;
  let limit = Infinity;
  if (list) list.n = 0;
  if (!leaves.connected) return null;
  function visit(id) {
    const candidate = other.nodes[id];
    const dx = node.x - candidate.x;
    const dy = node.y - candidate.y;
    if (dx * dx + dy * dy > limit) return;
    const score = gap2(other, node, candidate);
    if (score > limit) return;
    if (!list) {
      if (!pick || score < limit || id < pick.id) {
        limit = score;
        pick = candidate;
      }
      return;
    }
    const { nodes, scores } = list;
    let i = list.n;
    while (i && (score < scores[i - 1] || score === scores[i - 1] && id < nodes[i - 1].id)) {
      i--;
    }
    if (i === scores.length) return;
    if (list.n < scores.length) list.n++;
    for (let j = list.n - 1; j > i; j--) {
      scores[j] = scores[j - 1];
      nodes[j] = nodes[j - 1];
    }
    nodes[i] = candidate;
    scores[i] = score;
    pick = nodes[0];
    if (list.n === scores.length) limit = scores[list.n - 1];
  }
  const { cells, cols, rows, cellWidth: w } = other;
  // On a large, sparse board a ring search could cross thousands of
  // empty cells before seeing the other frontier.
  if (!cells || leaves.connected <= Math.max(96, cells.length / 6)) {
    for (let i = 0; i < leaves.connected; i++) {
      visit(leaves.ids[i]);
    }
    return pick;
  }
  // The existing metre grid is an exact spatial lower bound for the full
  // metric. Stop only once every unvisited cell is farther than the cutoff.
  const x = Math.floor(node.x / w);
  const y = Math.floor(node.y / w);
  for (let r = 0; r < Math.max(cols, rows); r++) {
    const l = x - r;
    const h = x + r;
    const t = y - r;
    const b = y + r;
    for (let j = Math.max(t, 0); j <= Math.min(b, rows - 1); j++) {
      const dy = Math.max(0, j * w - node.y, node.y - (j + 1) * w);
      if (dy * dy > limit) continue;
      const step = j === t || j === b ? 1 : 2 * r;
      for (let i = l; i <= h; i += step) {
        if (i < 0 || i >= cols) continue;
        const dx = Math.max(0, i * w - node.x, node.x - (i + 1) * w);
        if (dx * dx + dy * dy > limit) continue;
        const bin = cells[j * cols + i];
        for (let k = 0; k < bin.length; k++) {
          const id = bin[k];
          const slot = leaves.slots[id];
          if (slot >= 0 && slot < leaves.connected) visit(id);
        }
      }
    }
    const gap = Math.min(
      l > 0 ? node.x - l * w : Infinity,
      h + 1 < cols ? (h + 1) * w - node.x : Infinity,
      t > 0 ? node.y - t * w : Infinity,
      b + 1 < rows ? (b + 1) * w - node.y : Infinity,
    );
    if (gap === Infinity || gap * gap > limit) break;
  }
  return pick;
}

function costToGo(tree, node, other) {
  const candidate = other && nearest(other, node);
  const metres = candidate ? Math.sqrt(gap2(tree, node, candidate)) : Math.hypot(node.x - tree.goal.x, node.y - tree.goal.y);
  return Math.min(steering.signCost(1, tree), steering.signCost(-1, tree)) * metres;
}

// A deterministic ten-way tournament approximates the highest g + h.
// Small sets get an exact scan. Keep pruning independent of the random
// targets used for steering and bridge construction.
function prune(tree, cap, eraseLeaf, other) {
  const leaves = tree.leaves;
  // The opposite frontier is stationary only during this pruning pass.
  // Reuse repeated tournament estimates within it, never across frames.
  if (other && !leaves.estimates) {
    leaves.estimates = new Float64Array(tree.p.capacity);
    if (tree.index) tree.index.bytes += leaves.estimates.byteLength;
  }
  leaves.estimates?.fill(-1);
  while (tree.p.n > cap) {
    const root = tree.root ? leaves.slots[tree.root.id] : -1;
    const protect = tree.t < tree.protect;
    // Preserve detached components throughout their grace period unless the
    // hard budget would otherwise be impossible to satisfy.
    const end = protect && leaves.connected > Number(root >= 0 && root < leaves.connected) ? leaves.connected : leaves.n;
    const hole = root >= 0 && root < end ? root : end;
    const count = end - Number(hole < end);
    if (!count) break;
    let highest = -Infinity;
    let pick;
    for (let j = 0; j < 10 && j < count; j++) {
      let k = j;
      if (count > 10) {
        let x = leaves.seed;
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        leaves.seed = x >>> 0;
        k = Math.floor(leaves.seed * count / 4294967296);
      }
      const node = tree.nodes[leaves.ids[k + (k >= hole ? 1 : 0)]];
      let rank = protect ? 0 : node.parent < 0 ? 190 : 90;
      if (node.live) {
        let h = leaves.estimates?.[node.id] ?? -1;
        if (h < 0) {
          h = costToGo(tree, node, other);
          if (leaves.estimates) leaves.estimates[node.id] = h;
        }
        rank = node.cost + h;
      }
      if (rank > highest) {
        highest = rank;
        pick = node;
      }
    }
    if (!pick || pick === tree.root || pick.children.size) throw Error('Inconsistent leaf index');
    const before = tree.p.n;
    // Erase drops the leaf and tracks its parent, which may now be a leaf.
    eraseLeaf(tree, pick);
    if (tree.p.n >= before) throw Error('Leaf removal did not reduce the population');
  }
}

export const driveLeaves = {
  reset,
  track,
  drop,
  prune,
  nearest,
  costToGo
};
