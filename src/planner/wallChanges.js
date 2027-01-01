// Revalidate both forests when a wall snapshot changes without a full reset.

import { driveGuide } from '../driveGuide.js';
import { steering } from '../steering.js';
import { refreshLinks } from './bridges.js';
import { syncReverseTree } from './pair.js';
import { detachBranch, eraseLeaf } from './topology.js';
import { refreshEndpoints, repriceTree } from './treeLifecycle.js';
import { installWalls } from './world.js';
import { poseFree } from '../steering/vehicleSweep.js';

// Keep exploration focused near edited walls, including their previous
// positions. Reordering walls alone does not change the environment.
function changedWallLines(before, after) {
  const lines = [];
  function include(a, b) {
    // Opposite slopes can have identical bounds. Compare the actual
    // projected endpoints so reversing a slope invalidates old edges.
    const keys = new Set(b.map(q => JSON.stringify(q)));
    for (const q of a) {
      if (keys.has(JSON.stringify(q))) continue;
      const [x, y, w, h, shape] = q;
      if (shape) {
        const points = shape.line ?? shape.polygon;
        const end = shape.line ? 2 : points.length;
        for (let i = 0; i < end; i += 2) {
          const j = (i + 2) % points.length;
          lines.push({ x: points[i], y: points[i + 1], X: points[j], Y: points[j + 1] });
        }
      } else {
        const u = w < h ? w / 2 : 0;
        const node = w < h ? 0 : h / 2;
        lines.push({
          x: x + u,
          y: y + node,
          X: x + w - u,
          Y: y + h - node
        });
      }
    }
  }
  include(before, after);
  include(after, before);
  return lines;
}

function retestTree(state, lines) {
  refreshEndpoints(state);
  // A changed wall can bisect an already detached component. Keep the
  // surviving subtrees and stable IDs on both sides, even when unreachable.
  // The nearest surface may change even far from the edit. Refresh all
  // saved exposure integrals once on commit, including when weight is zero.
  const ids = state.p.ids.subarray(0, state.p.n);
  for (const id of ids) {
    const edge = state.edges[id];
    if (!edge) continue;
    const next = steering.recheck(state, edge);
    if (next) {
      state.edges[id] = next; // identical geometry and edge index
    } else {
      detachBranch(state, state.nodes[id]);
    }
  }
  for (let d = state.p.n - 1; d >= 0; d--) {
    const node = state.nodes[state.p.ids[d]];
    if (poseFree(state, node)) continue;
    for (const child of node.children) {
      detachBranch(state, state.nodes[child]);
    }
    if (node !== state.root) eraseLeaf(state, node);
  }
  for (const id of state.finishIds) {
    const node = state.nodes[id];
    node.finish = steering.recheck(state, node.finish);
    if (!node.finish) state.finishIds.delete(id);
  }
  if (lines.length && !state.invalid) {
    state.focus = {
      lines: lines.slice(-48),
      walls: true,
      t: state.t
    };
    state.protect = state.t + 2;
  }
}

export function applyWalls(state, options, reset) {
  const before = state.blocks;
  const reverse = state.reverse;
  installWalls(state, options);
  syncReverseTree(state);
  if (reset) return;
  const lines = changedWallLines(before, state.blocks);
  if (!lines.length) {
    if (!state.invalid) {
      state.guide = driveGuide.build(state);
      reverse.guide = driveGuide.build(reverse);
    }
    return;
  }
  const prev = state.best;
  // No alternate path from an older world may survive unchecked. This
  // includes preview splices, cut jobs, cached reversed edges and the
  // incumbent, which can legitimately outlive every node along its path.
  if (state.drag) state.drag.prior = null;
  state.convert = new WeakMap();
  retestTree(state, lines);
  retestTree(reverse, lines);
  let retained = null;
  if (prev && !state.invalid) {
    const edges = prev.edges.map(edge => steering.recheck(state, edge));
    if (edges.every(Boolean)) retained = {
      edges,
      split: prev.split
    };
  }
  repriceTree(state, retained);
  repriceTree(reverse, null);
  state.links = state.links.filter(link => {
    link.edge = steering.recheck(state, link.edge);
    return link.edge;
  });
  refreshLinks(state);
}
