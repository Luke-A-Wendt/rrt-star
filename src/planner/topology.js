// Tree mutation primitives. Update the pool, spatial index, leaf index and
// parent/child relationships together. IDs survive changes to dense slots.

import { driveIndex } from '../driveIndex.js';
import { driveLeaves } from '../driveLeaves.js';
import { VIEW_HEIGHT } from '../settings.js';
import { cellIndex, reverseEdge } from './geometry.js';
import { arrivalCost, tryGoalConnection, considerTerminalEdge } from './routes.js';

export function insertNode(tree, pose, parent, edge) {
  const { p: pool } = tree;
  const cost = parent ? arrivalCost(tree, parent, edge) : 0;
  const gear = edge?.sig ?? pose.gear ?? 0;
  const slot = pool.add(pose.x * tree.ppm, VIEW_HEIGHT - pose.y * tree.ppm, pose.h, pose.k, gear, 0, cost, edge?.length || 0);
  if (slot < 0) throw Error('Tree capacity');
  const id = pool.ids[slot];
  const bin = cellIndex(tree, pose.x, pose.y);
  // Count accepted samples from both directions, even after pruning.
  if (tree.coverage && tree.coverage[bin] < 255) tree.coverage[bin]++;
  const bucket = tree.cells[bin];
  const node = {
    bin,
    bucketSlot: bucket.length,
    x: pose.x,
    y: pose.y,
    h: pose.h,
    k: pose.k,
    hx: pose.hx,
    hy: pose.hy,
    finish: null,
    id,
    gen: pool.gen[id],
    parent: parent?.id ?? -1,
    children: new Set(),
    cost,
    gear,
    live: true,
    joinedAt: null
  };
  tree.nodes[id] = node;
  driveIndex.put(tree, id, slot);
  driveIndex.edge(tree, id, edge);
  if (parent) {
    parent.children.add(id);
    driveLeaves.track(tree, parent);
  }
  driveLeaves.track(tree, node);
  tree.connected[bin]++;
  tree.attached[id] = 1;
  bucket.push(id);
  tree.xs[id] = node.x;
  tree.ys[id] = node.y;
  tree.live++;
  tree.recent.push(node);
  tryGoalConnection(tree, node);
  return node;
}

// An unconnected component is still a tree in the same pool. Its root has
// no incoming edge. Infinite cost is stored as a finite sentinel in the pool.
export function updateNode(tree, node, cost, gear) {
  const slot = tree.p.find(node.id, node.gen);
  node.gear = gear;
  node.cost = cost;
  if (tree.p.u[slot] >= 0 !== node.live) {
    driveIndex.connected(tree, node.id, node.live);
    driveLeaves.track(tree, node);
  }
  tree.p.u[slot] = node.live ? cost : -1;
  tree.p.kind[slot] = gear;
  tree.p.v[slot] = tree.edges[node.id]?.length || 0;
}

export function detachBranch(tree, node) {
  if (node.parent >= 0) removeChild(tree, tree.nodes[node.parent], node.id);
  node.parent = -1;
  driveIndex.edge(tree, node.id, null);
  if (node.live) {
    const stack = [node];
    while (stack.length) {
      const current = stack.pop();
      current.live = false;
      tree.live--;
      tree.connected[current.bin]--;
      tree.attached[current.id] = 0;
      current.joinedAt = null;
      updateNode(tree, current, Infinity, current.gear);
      for (const id of current.children) {
        stack.push(tree.nodes[id]);
      }
    }
  }
  updateNode(tree, node, Infinity, 0);
}

function reverseParentChain(tree, node) {
  const chain = [];
  while (node.parent >= 0) {
    const up = tree.nodes[node.parent];
    removeChild(tree, up, node.id);
    chain.push([node, up, tree.edges[node.id]]);
    node = up;
  }
  for (const [child, up, edge] of chain) {
    child.children.add(up.id);
    driveLeaves.track(tree, child);
    up.parent = child.id;
    driveIndex.edge(tree, up.id, reverseEdge(tree, edge));
  }
}

function updateDescendants(tree, node, joined = false) {
  let checked = 0;
  const stack = [node];
  while (stack.length) {
    const current = stack.pop();
    const edge = tree.edges[current.id];
    if (joined) {
      current.live = true;
      tree.live++;
      tree.connected[current.bin]++;
      tree.attached[current.id] = 1;
      if (current !== node) {
        current.joinedAt = tree.t;
        tree.reused++;
        if (edge.sig < 0) tree.relax.push(current);
      }
    }
    const parent = tree.nodes[current.parent];
    updateNode(tree, current, edge ? arrivalCost(tree, parent, edge) : 0, edge?.sig || 0);
    // Recheck terminal edges incrementally for a large restored subtree.
    if (current.finish) considerTerminalEdge(tree, current, current.finish);
    if (!tree.backward) {
      if (joined || current === tree.root || ++checked > 24) {
        tree.pending.push(current);
      } else {
        tryGoalConnection(tree, current);
      }
    }
    for (const id of current.children) {
      stack.push(tree.nodes[id]);
    }
  }
}

export function graftBranch(tree, node, parent, edge) {
  if (node.live || !parent.live) return;
  reverseParentChain(tree, node);
  node.parent = parent.id;
  parent.children.add(node.id);
  driveLeaves.track(tree, parent);
  driveIndex.edge(tree, node.id, edge);
  node.joinedAt = tree.t;
  tree.joins++;
  // New bridges often reverse several edges. Revisit costly arrivals first.
  if (tree.relax.length > tree.p.capacity) tree.relax.splice(0, tree.relax.length - tree.p.capacity);
  tree.relax.push(node);
  updateDescendants(tree, node, true);
}

export function rewireNode(tree, node, parent, edge) {
  const fresh = arrivalCost(tree, parent, edge);
  // With a different incoming gear, bound any extra shift charged to a child.
  if (!(fresh + (edge.sig === node.gear ? 0 : tree.shift) < node.cost - 1e-7)) return;
  removeChild(tree, tree.nodes[node.parent], node.id);
  node.parent = parent.id;
  parent.children.add(node.id);
  driveLeaves.track(tree, parent);
  driveIndex.edge(tree, node.id, edge);
  tree.changes++;
  updateDescendants(tree, node);
}

export function removeChild(tree, node, id) {
  node.children.delete(id);
  if (!node.children.size) driveLeaves.track(tree, node);
}

export function eraseLeaf(tree, node) {
  driveLeaves.drop(tree, node);
  if (node.parent >= 0) removeChild(tree, tree.nodes[node.parent], node.id);
  if (node.live) {
    tree.live--;
    tree.connected[node.bin]--;
    tree.attached[node.id] = 0;
  }
  const list = tree.cells[node.bin];
  const last = list.pop();
  if (last !== node.id) {
    list[node.bucketSlot] = last;
    tree.nodes[last].bucketSlot = node.bucketSlot;
  }
  const slot = tree.p.find(node.id, node.gen);
  driveIndex.drop(tree, node.id, slot);
  driveIndex.edge(tree, node.id, null);
  tree.finishIds.delete(node.id);
  tree.p.erase(slot);
  tree.nodes[node.id] = null;
}

export function pruneToCapacity(tree, cap, other) {
  if (tree.p.n > cap) driveLeaves.prune(tree, cap, eraseLeaf, other);
}
