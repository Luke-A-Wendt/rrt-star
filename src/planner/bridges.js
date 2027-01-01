// Bidirectional search. Reuse checked bridges and connect new frontiers.
// The ranking heuristic orders attempts but cannot accept an unchecked edge.

import { cutGeometry } from '../cutGeometry.js';
import { driveLeaves } from '../driveLeaves.js';
import { SEARCH } from '../settings.js';
import { steering } from '../steering.js';
import { toTravelEdge, intersectsCut } from './geometry.js';
import { weightedLength, considerRoute } from './routes.js';

const { PI, min, max, abs, floor, sqrt } = Math;
const { wrap, signCost, connect } = steering;

export function invalidateLinks(state, lines) {
  const links = state.links;
  for (let i = links.length - 1; i >= 0; i--) {
    const edge = links[i].edge;
    if (lines.some(line => cutGeometry.hit(edge, line, line.radius))) {
      links[i] = links[links.length - 1];
      links.pop();
    }
  }
}

// Retain sampled bridges even when a side is detached. A live handle can
// become useful again after a subtree is reconnected or its cost changes.
function bridgeLowerBound(state, startNode, goalNode, sig) {
  const departure = startNode.gear && startNode.gear !== sig ? state.shift : 0;
  const arrival = goalNode.gear && goalNode.gear !== sig ? state.shift : 0;
  return startNode.cost + goalNode.cost + (departure + arrival);
}

function considerBridge(state, startNode, goalNode, edge) {
  if (!startNode.live || !goalNode.live || state.invalid) return;
  const cost = bridgeLowerBound(state, startNode, goalNode, edge.sig) + steering.edgeTiming(state, edge).time;
  if (cost >= (state.best?.score ?? Infinity) - 1e-8) return;
  const route = [edge];
  for (let node = startNode; node.parent >= 0; node = state.nodes[node.parent]) {
    route.push(state.edges[node.id]);
  }
  route.reverse();
  const split = route.length - 1;
  for (let node = goalNode; node.parent >= 0; node = state.reverse.nodes[node.parent]) {
    route.push(toTravelEdge(state, state.reverse.edges[node.id]));
  }
  considerRoute(state, route);
  if (state.best?.edges === route) state.best.split = split;
}

export function refreshLinks(state) {
  const links = state.links;
  state.bridges = 0;
  for (let j = links.length - 1; j >= 0; j--) {
    const { a, b, edge } = links[j];
    if (state.p.find(a.id, a.gen) < 0 || state.reverse.p.find(b.id, b.gen) < 0) {
      links[j] = links[links.length - 1];
      links.pop();
      continue;
    }
    if (a.live && b.live) {
      state.bridges++;
      considerBridge(state, a, b, edge);
    }
  }
}

function joinNearbyNodes(state, fromStart, node) {
  const reverse = state.reverse;
  const other = fromStart ? reverse : state;
  if (!node.live || !other.live || node.cost >= state.best?.score) return;
  const w = state.cellWidth;
  const x = node.x;
  const y = node.y;
  const radius = (state.best ? 4.8 : 7) * state.stride;
  const radiusSquared = radius * radius;
  const lo = max(0, floor((x - radius) / w));
  const hi = min(state.cols - 1, floor((x + radius) / w));
  const end = min(state.rows - 1, floor((y + radius) / w));
  const best = state.best?.score ?? Infinity;
  const { xs, ys, connected, attached, cells, nodes } = other;
  // Retain the best few lower bounds. In crowded cells rotate a small
  // window through the dense list to bound steering work per frame.
  const ids = state.pairs;
  const ranks = state.ranks;
  const gears = state.gears;
  const keep = state.best && !(state.burst && state.best.reverse) ? min(2, ids.length) : ids.length;
  let count = 0;
  for (let j = max(0, floor((y - radius) / w)); j <= end; j++) {
    for (let i = lo; i <= hi; i++) {
      const bin = j * state.cols + i;
      if (!connected[bin]) continue;
      const list = cells[bin];
      const len = list.length;
      const k0 = len > 10 ? (state.frame * 13 + node.id) % len : 0;
      for (let t = 0; t < min(len, 10); t++) {
        const id = list[(k0 + t) % len];
        if (!attached[id]) continue;
        const dx = xs[id] - x;
        const dy = ys[id] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 0.0225 || d2 > radiusSquared) continue;
        const u = nodes[id];
        const d = sqrt(d2);
        if (node.cost + u.cost + d * min(state.forwardCost, state.reverseCost) >= best) continue;
        const alignment = (node.hx * dx + node.hy * dy) / d;
        const otherAlignment = -(u.hx * dx + u.hy * dy) / d;
        for (let sig = 1; sig >= -1; sig -= 2) {
          if (sig * alignment < -0.16 || sig * otherAlignment < -0.16) continue;
          const bound = bridgeLowerBound(state, u, node, sig) + signCost(sig, state) * d;
          if (bound >= best) continue;
          const rank = bound + (2 - sig * (alignment + otherAlignment)) * 2.8 * state.stride + abs(u.k + node.k) * 1.5;
          if (count === keep && rank >= ranks[count - 1]) continue;
          let pos = min(count, keep - 1);
          if (count < keep) count++;
          while (pos > 0 && rank < ranks[pos - 1]) {
            ranks[pos] = ranks[pos - 1];
            ids[pos] = ids[pos - 1];
            gears[pos] = gears[pos - 1];
            pos--;
          }
          ranks[pos] = rank;
          ids[pos] = id;
          gears[pos] = sig;
        }
      }
    }
  }
  for (let j = 0; j < count; j++) {
    const u = nodes[ids[j]];
    const a = fromStart ? node : u;
    const b = fromStart ? u : node;
    const sig = gears[j];
    if (tryBridge(state, a, b, sig)) return;
  }
}

// Both ordinary neighborhood links and frontier matches pass through the
// same signed steering, swept-wall and active cut checks. The gap estimate
// is a priority only. The full route score decides which feasible bridge wins.
function tryBridge(state, startNode, goalNode, sig) {
  const limit = ((state.best?.score ?? Infinity) - bridgeLowerBound(state, startNode, goalNode, sig)) / signCost(sig, state);
  if (limit <= 0 || state.forwardStart && startNode === state.root && sig < 0) return false;
  const edge = connect(state, startNode, {
    x: goalNode.x,
    y: goalNode.y,
    h: wrap(goalNode.h + PI),
    k: -goalNode.k
  }, sig, limit, limit);
  if (!edge || weightedLength(state, edge) >= limit || intersectsCut(state, edge)) return false;
  if (state.links.some(link => link.a === startNode && link.b === goalNode && link.edge.sig === sig)) return false;
  if (state.links.length >= SEARCH.maxBridges) {
    const old = state.links.shift();
    if (old.a.live && old.b.live) state.bridges--;
  }
  state.links.push({
    a: startNode,
    b: goalNode,
    edge
  });
  state.bridges++;
  considerBridge(state, startNode, goalNode, edge);
  return true;
}

// Insert one candidate in score order, reusing the last slot when full.
// A match may come from either frontier. Ignore a duplicate at equal or lower priority.
function rankProposal(proposals, count, keep, rank, start, goal, sig) {
  if (count === keep && rank >= proposals[count - 1].rank) return count;
  let position = 0;
  while (position < count && proposals[position].rank <= rank) {
    const old = proposals[position];
    if (old.a === start && old.b === goal && old.sig === sig) return count;
    position++;
  }
  const item = proposals[min(count, keep - 1)];
  if (count < keep) count++;
  for (let i = count - 1; i > position; i--) {
    proposals[i] = proposals[i - 1];
  }
  item.rank = rank;
  item.a = start;
  item.b = goal;
  item.sig = sig;
  proposals[position] = item;
  return count;
}

// Match new tips and a rotating slice of older ones in both directions.
// A close tip behind a wall or facing away shouldn't monopolize attempts.
function joinLeaves(state) {
  const { matches, proposals } = state;
  const keep = state.best ? min(6, proposals.length) : proposals.length;
  let proposalCount = 0;
  function propose(tree, other, node) {
    if (!node.live || node.children.size || node.cost >= state.best?.score) return;
    driveLeaves.nearest(other, node, matches);
    for (let j = 0; j < matches.n; j++) {
      const u = matches.nodes[j];
      const dx = u.x - node.x;
      const dy = u.y - node.y;
      const d = sqrt(dx * dx + dy * dy);
      if (d < 0.00001 || d > 12 * state.stride) continue;
      const h = (dx * node.hx + dy * node.hy) / d;
      const g = -(dx * u.hx + dy * u.hy) / d;
      const a = tree === state ? node : u;
      const b = tree === state ? u : node;
      for (let sig = 1; sig >= -1; sig -= 2) {
        if (sig * h < -0.16 || sig * g < -0.16) continue;
        const fixed = bridgeLowerBound(state, a, b, sig);
        const rate = signCost(sig, state);
        if (fixed + rate * d >= state.best?.score) continue;
        const rank = fixed + rate * (sqrt(matches.scores[j]) + (2 - sig * (h + g)) * 2.8 * state.stride);
        proposalCount = rankProposal(proposals, proposalCount, keep, rank, a, b, sig);
      }
    }
  }
  for (const tree of [state, state.reverse]) {
    const other = tree === state ? state.reverse : state;
    const q = tree.leaves;
    const m = tree.recent.length;
    const count = min(m, state.best ? 4 : 12);
    for (let i = 0; i < count; i++) {
      const node = tree.recent[m - 1 - floor(i * m / count)];
      if (tree.nodes[node.id] === node) propose(tree, other, node);
    }
    const older = min(q.connected, state.best ? 6 : 10);
    for (let i = 0; i < older; i++) {
      q.cursor = (q.cursor + 1) % q.connected;
      propose(tree, other, tree.nodes[q.ids[q.cursor]]);
    }
  }
  for (let i = 0; i < proposalCount; i++) {
    const p = proposals[i];
    tryBridge(state, p.a, p.b, p.sig);
    p.a = p.b = null;
  }
  matches.nodes.length = matches.n = 0;
}

export function connectTrees(state) {
  const reverse = state.reverse;
  if (state.invalid) {
    state.bridges = 0;
    return;
  }
  refreshLinks(state);
  joinLeaves(state);
  for (const tree of [state, reverse]) {
    const m = tree.recent.length;
    const limit = min(m, state.burst ? 8 : state.best ? 2 : 8);
    for (let j = 0; j < limit; j++) {
      const node = tree.recent[m - 1 - floor(j * m / limit)];
      if (tree.nodes[node.id] === node) joinNearbyNodes(state, tree === state, node);
    }
    tree.recent.length = 0;
    // Resample retained IDs too, particularly after a cut or endpoint edit.
    if (!state.best || tree.frame % 5 === 0) {
      const id = tree.p.ids[state.crossWalk++ * 37 % tree.p.n];
      joinNearbyNodes(state, tree === state, tree.nodes[id]);
    }
  }
}
