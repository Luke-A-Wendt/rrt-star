// Walls occupy edges of metre squares. A flood through the open edges
// preserves narrow doorways and never leaks through a touching corner.
import { angledRegions } from './angledRegions.js';
import { WALL_INSET, WALL_THICKNESS } from './settings.js';

const WEST = 1, EAST = 2, SOUTH = 4, NORTH = 8;
const EPS = 1e-8;
const round = metres => Math.round(metres * 100) / 100;

// The first and last squares are clipped by the frame. A capped endpoint
// touching the frame closes the entire partial edge, even when rounding
// its coordinate would otherwise leave a phantom opening.
function barriers(walls, cols, rows, right, top) {
  const edges = new Uint8Array(cols * rows);
  for (let i = 0; i < edges.length; i += cols) {
    edges[i] |= WEST;
    edges[i + cols - 1] |= EAST;
  }
  for (let x = 0; x < cols; x++) {
    edges[x] |= SOUTH;
    edges[edges.length - cols + x] |= NORTH;
  }

  for (const [x, y, w, h] of walls) {
    const vertical = w < h;
    const line = Math.round(vertical ? x + w / 2 : y + h / 2);
    if (line <= 0 || line >= (vertical ? cols : rows)) continue;
    const a = vertical ? y : x;
    const b = a + (vertical ? h : w);
    const first = a <= WALL_INSET + EPS ? 0 : Math.round(a);
    const atFrame = b >= (vertical ? top : right) - EPS;
    const end = atFrame ? (vertical ? rows : cols) : Math.round(b);
    if (vertical) {
      for (let i = first * cols + line; i < end * cols + line; i += cols) {
        edges[i - 1] |= EAST;
        edges[i] |= WEST;
      }
    } else {
      for (let i = line * cols + first; i < line * cols + end; i++) {
        edges[i - cols] |= NORTH;
        edges[i] |= SOUTH;
      }
    }
  }
  return edges;
}

function flood(edges, cols) {
  const labels = new Int32Array(edges.length);
  const queue = new Int32Array(edges.length);
  let largest = 0, maxSize = 0;
  let id, size;
  function visit(cell) {
    if (labels[cell]) return;
    labels[cell] = id;
    queue[size++] = cell;
  }

  for (let seed = 0; seed < edges.length; seed++) {
    if (labels[seed]) continue;
    id = seed + 1;
    size = 0;
    visit(seed);
    for (let head = 0; head < size; head++) {
      const cell = queue[head], mask = edges[cell];
      if (!(mask & WEST)) visit(cell - 1);
      if (!(mask & EAST)) visit(cell + 1);
      if (!(mask & SOUTH)) visit(cell - cols);
      if (!(mask & NORTH)) visit(cell + cols);
    }
    if (size > maxSize) {
      largest = id;
      maxSize = size;
    }
  }
  return { labels, largest };
}

// Grow matching horizontal runs into rectangles so a large closed room
// adds just one solid obstacle to the renderer and the collision index.
function solids({ labels, largest }, cols, rows, right, top) {
  const result = [], previous = new Array(cols);
  for (let y = 0; y < rows; y++) {
    const start = y * cols;
    for (let x = 0; x < cols;) {
      if (labels[start + x] === largest) {
        x++;
        continue;
      }
      const left = x;
      while (x < cols && labels[start + x] !== largest) x++;
      const above = previous[left];
      if (above && above[1] + above[3] === y && above[2] === x - left) {
        above[3]++;
      } else {
        previous[left] = [left, y, x - left, 1];
        result.push(previous[left]);
      }
    }
  }

  for (const rect of result) {
    const [x, y, w, h] = rect;
    rect[0] = Math.max(WALL_INSET, x);
    rect[1] = Math.max(WALL_INSET, y);
    rect[2] = round((x + w === cols ? right : x + w) - rect[0]);
    rect[3] = round((y + h === rows ? top : y + h) - rect[1]);
  }
  return result;
}

export function enclosedRegions(board, walls) {
  if (!walls.length) return [];
  if (walls.some(wall => wall[4])) return angledRegions(board, walls);
  const right = board.width - WALL_INSET, top = board.height - WALL_INSET;
  // A partial strip wholly covered by a wall's half-thickness cannot
  // provide an extra lane past the end of that wall.
  const half = WALL_THICKNESS / 2;
  const cols = Math.ceil(right - half - EPS), rows = Math.ceil(top - half - EPS);
  const edges = barriers(walls, cols, rows, right, top);
  return solids(flood(edges, cols), cols, rows, right, top);
}
