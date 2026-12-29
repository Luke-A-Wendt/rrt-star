// Split the free space between actual wall faces into trapezoids. Between
// consecutive wall corners and edge crossings the vertical order is fixed.
// Work in metres so neither the camera scale nor driver clearance affects
// which areas are sealed.
import { CellComponents } from './CellComponents.js';
import { WALL_INSET, WALL_THICKNESS } from './settings.js';
import { wallPolygon } from './wallShape.js';

const EPS = 1e-8;
const height = (edge, x) => edge.y + (x - edge.x) * edge.slope;

function outlines(board, walls) {
  const left = WALL_INSET, right = board.width - left;
  // Treat everything below the floor and above the ceiling as solid.
  const edges = [
    { x: left, end: right, y: left, slope: 0, delta: -1 },
    { x: left, end: right, y: board.height - left, slope: 0, delta: 1 },
  ];
  for (const wall of walls) {
    const points = wallPolygon(wall);
    for (let i = 0; i < points.length; i += 2) {
      const j = (i + 2) % points.length;
      const a = points[i], b = points[j];
      const x = Math.max(left, Math.min(a, b));
      const end = Math.min(right, Math.max(a, b));
      // A vertical side lies on an event boundary, with no interior span.
      if (end - x <= EPS) continue;
      const slope = (points[j + 1] - points[i + 1]) / (b - a);
      const y = points[i + 1] + slope * (x - a);
      // On a counterclockwise outline a rightward edge enters the wall
      // when scanning upwards. Leftward edges leave it.
      edges.push({ x, end, y, slope, delta: b > a ? 1 : -1 });
    }
  }
  return edges.sort((a, b) => a.x - b.x);
}

function events(edges) {
  const cuts = [], active = [];
  for (const edge of edges) {
    cuts.push(edge.x, edge.end);
    let count = 0;
    for (const other of active) {
      if (other.end <= edge.x + EPS) continue;
      active[count++] = other;
      if (edge.slope === other.slope) continue;
      const x = edge.x + (height(other, edge.x) - edge.y) / (edge.slope - other.slope);
      if (x > edge.x + EPS && x < Math.min(other.end, edge.end) - EPS) cuts.push(x);
    }
    active.length = count;
    active.push(edge);
  }
  return cuts.sort((a, b) => a - b);
}

// Scan a slab from bottom to top. Only gaps where no walls overlap are free.
// Adjacent gaps connect through positive-length openings, never a single
// point. Keep a straight gap in one piece across unrelated events.
function scan(left, right, active, previous, shapes, joins) {
  const gaps = [];
  let depth = 1, lower, first = 0;
  for (const edge of active) {
    depth += edge.delta;
    if (depth === 0) {
      lower = edge;
      continue;
    }
    if (depth !== 1 || edge.delta !== 1 || edge.mid - lower.mid <= EPS) continue;
    const bottom = height(lower, left), top = height(edge, left);
    while (first < previous.length && height(previous[first].upper, left) <= bottom + EPS) first++;
    const prior = previous[first];
    if (prior && prior.lower === lower && prior.upper === edge) {
      prior.right = right;
      gaps.push(prior);
      continue;
    }
    const id = shapes.length;
    const gap = { id, left, right, lower, upper: edge };
    shapes.push(gap);
    gaps.push(gap);
    for (let i = first; i < previous.length; i++) {
      const old = previous[i];
      const lo = height(old.lower, left);
      if (lo >= top - EPS) break;
      const hi = height(old.upper, left);
      if (Math.min(top, hi) - Math.max(bottom, lo) > EPS) joins.push(id, old.id);
    }
  }
  return gaps;
}

function partition(edges) {
  const cuts = events(edges);
  const shapes = [], joins = [], active = [];
  let previous = [], left = cuts[0], start = 0;
  for (const right of cuts) {
    if (right <= left + EPS) continue;
    while (start < edges.length && edges[start].x <= left + EPS) active.push(edges[start++]);
    const middle = (left + right) / 2;
    // The prior strip is already in order. Only a new wall or a crossing
    // can perturb that order, so insert into the sorted prefix as we go.
    let count = 0;
    for (const edge of active) {
      if (edge.end <= left + EPS) continue;
      edge.mid = height(edge, middle);
      let i = count++;
      while (i && active[i - 1].mid > edge.mid) {
        active[i] = active[i - 1];
        i--;
      }
      active[i] = edge;
    }
    active.length = count;
    previous = scan(left, right, active, previous, shapes, joins);
    left = right;
  }
  const groups = new CellComponents(shapes.length);
  for (let i = 0; i < joins.length; i += 2) groups.join(joins[i], joins[i + 1]);
  return { groups, shapes };
}

function solid({ left, right, lower, upper }) {
  const a = height(lower, left), b = height(lower, right);
  const c = height(upper, right), d = height(upper, left);
  const bottom = Math.min(a, b);
  const rect = [left, bottom, right - left, Math.max(c, d) - bottom];
  // Keep rectangles compact unless their thickness would identify them
  // as a wall plate. Omit duplicate vertices at the tip of a triangle.
  if (!lower.slope && !upper.slope && Math.abs(Math.min(rect[2], rect[3]) - WALL_THICKNESS) > 1e-6) return rect;
  const polygon = [left, a, right, b];
  if (c - b > EPS) polygon.push(right, c);
  if (d - a > EPS) polygon.push(left, d);
  return [...rect, { polygon }];
}

export function angledRegions(board, walls) {
  const { groups, shapes } = partition(outlines(board, walls));
  const areas = new Float64Array(shapes.length);
  let largest = 0;
  for (const { id, left, right, lower, upper } of shapes) {
    const group = groups.root(id);
    const mid = (left + right) / 2;
    areas[group] += (right - left) * (height(upper, mid) - height(lower, mid));
    if (areas[group] > areas[largest]) largest = group;
  }
  return shapes.filter(gap => groups.root(gap.id) !== largest).map(solid);
}
