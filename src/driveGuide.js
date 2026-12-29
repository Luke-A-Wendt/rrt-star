// Guide the random search with shortest cell distances, allowing ties at junctions.

import { cellAt, clearCellAt } from './guideCells.js';
import { seed } from './gridRoute.js';
import { driveMaps } from './driveMaps.js';

// Uniform edge weights make the FIFO queue a Dijkstra priority queue:
// each distance is settled before the next larger one can be popped.
export function distances(links, index) {
  const dist = new Int16Array(links.length).fill(-1);
  const queue = new Int16Array(links.length);
  let tail = 1;
  queue[0] = index;
  dist[index] = 0;
  for (let i = 0; i < tail; i++) {
    const k = queue[i];
    for (const j of links[k]) {
      if (dist[j] === -1) {
        dist[j] = dist[k] + 1;
        queue[tail++] = j;
      }
    }
  }
  return dist;
}

function build(state) {
  const grid = state.lattice ?? driveMaps[state.map].lattice;
  const { links } = grid;
  const site = (x, y) => cellAt(grid, x, y);
  // Test visibility for the two ends only. Frontier scoring still uses
  // fast cell lookup, and RRT* can explore even without a direct approach.
  const startCell = ({ x, y }) => {
    const k = clearCellAt(grid, x, y, state, state.passages);
    return k >= 0 ? k : site(x, y);
  };
  const index = startCell(state.goal);
  if (state.guide?.index === index && state.guide.grid === grid) return state.guide;
  const dist = distances(links, index);
  // Keep equally short alternatives available rather than committing to one
  // choice in an open junction. Each tree has a separate goal and frontier.
  const cache = [];
  const choices = k => cache[k] ??= links[k].filter(j => dist[j] < dist[k]);
  return {
    grid,
    site,
    startCell,
    index,
    dist,
    choices,
    frontId: -1,
    frontGen: 0
  };
}

function sample(state) {
  const { p: pool, nodes, rand, passages, guide } = state;
  const { site, dist, choices } = guide;
  const old = pool.find(guide.frontId, guide.frontGen) < 0 ? null : nodes[guide.frontId];
  let frontier = null;
  let cell = -1;
  let best = Infinity;
  // A cached ID is usable only if this exact generation remains
  // connected. Include recent arrivals and a random cross-section of the
  // retained pool to recover quickly when a cut invalidates the frontier.
  const count = Math.min(pool.n, 48);
  for (let i = -1; i < count; i++) {
    const candidate = i < 0 ? old : nodes[pool.ids[i < 12 ? pool.n - 1 - i : Math.floor(rand() * pool.n)]];
    if (!candidate?.live) continue;
    const cellIndex = site(candidate.x, candidate.y);
    const d = dist[cellIndex];
    if (d < 0 || d > best) continue;
    const dx = candidate.x - passages[cellIndex][0];
    const dy = candidate.y - passages[cellIndex][1];
    const [x, y] = d ? passages[choices(cellIndex)[0]] : [state.goal.x, state.goal.y];
    const X = x - candidate.x;
    const Y = y - candidate.y;
    const off = 1 - (X * candidate.hx + Y * candidate.hy) / Math.max(0.01, Math.sqrt(X * X + Y * Y));
    const score = d + 0.009 * Math.sqrt(dx * dx + dy * dy) + Math.min(1.6, Math.abs(candidate.k) * 5) + (candidate.gear < 0 ? 0.25 : 0) + off + rand() * 0.4;
    if (score < best) {
      frontier = candidate;
      best = score;
      cell = cellIndex;
    }
  }
  if (!frontier) return;
  guide.frontId = frontier.id;
  guide.frontGen = frontier.gen;
  if (!dist[cell]) return {
    v: frontier,
    x: state.goal.x,
    y: state.goal.y,
    h: state.goal.h
  };
  const pick = k => {
    const list = choices(k);
    return list[Math.floor(rand() * list.length)];
  };
  let to = pick(cell);
  // Longer steps in straight passages, shorter at bends. Make a turn
  // halfway through a junction and aim along the tangent at its center.
  if (dist[to] && state.a >= 0.5 && rand() < 0.48) {
    const farther = pick(to);
    if (farther - to === to - cell) {
      cell = to;
      to = farther;
    }
  }
  const [x, y] = passages[to];
  if (!dist[to] && rand() < 0.55) return {
    v: frontier,
    x: state.goal.x,
    y: state.goal.y,
    h: state.goal.h
  };
  const [x0, y0] = passages[cell];
  // Extend the final tangent by the actual incoming link length.
  const approach = Math.abs(x - x0) + Math.abs(y - y0);
  const [X, Y] = dist[to] ? passages[pick(to)] : [x + approach * state.goal.hx, y + approach * state.goal.hy];
  const h = Math.atan2(Y - y0, X - x0);
  // Round a tight corner by pulling the target towards the adjacent
  // passages. This remains a sample, never an unchecked shortcut.
  const blend = state.a < 0.5 && dist[to] ? 0.14 + 0.07 * rand() : 0;
  const width = state.a < 0.25 ? 0.4 : 1;
  return {
    v: frontier,
    x: x + blend * (X + x0 - 2 * x) + width * (rand() - 0.5),
    y: y + blend * (Y + y0 - 2 * y) + width * (rand() - 0.5),
    h: h + 0.1 * width * (rand() - 0.5)
  };
}

export const driveGuide = {
  build,
  sample,
  seed
};
