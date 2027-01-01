// Open the rooms and their corridors before carving the surrounding maze.
// The spanning tree preserves a route to every cell, including dead ends.
import { CellComponents } from './CellComponents.js';

const ZONE_SIZE = 10; // guide cells per side, adjusted to fit the board
const ROOM_DEPTH = 2;
const MIN_HALL = 3; // in cells between doorways
const EXTRA_OPENING = .012; // occasional shortcut between connected cells

function bands(count) {
  const n = Math.max(1, Math.round(count / ZONE_SIZE));
  const edges = Array.from({ length: n + 1 }, (_, i) => Math.round(i * count / n));
  return edges.slice(1).map((end, i) => ({ start: edges[i], size: end - edges[i] }));
}

function districts({ cols, rows, xLines, yLines }, random) {
  const rooms = new Int32Array(cols * rows);
  const halls = new Uint8Array(cols * rows);
  const recess = new Uint8Array(cols * rows);
  const corridors = [];
  const minimum = ROOM_DEPTH * 2 + MIN_HALL;
  for (const y of bands(rows)) {
    for (const x of bands(cols)) {
      // Coarse settings can leave too few cells for a pair of rooms.
      // Wilson's walk still carves the entire district.
      if (Math.max(x.size, y.size) < minimum || Math.min(x.size, y.size) < 5) continue;
      const horizontal = x.size >= minimum && (y.size < minimum || random() < .5);
      const along = horizontal ? x : y;
      const across = horizontal ? y : x;
      // Leave an outside passage around the two rooms and their jambs.
      const lane = across.start + 2 + Math.floor(random() * (across.size - 4));
      const length = minimum + Math.floor(random() * (along.size - minimum + 1));
      const first = along.start + Math.floor(random() * (along.size - length + 1));
      const start = first + ROOM_DEPTH;
      const end = first + length - ROOM_DEPTH;
      corridors.push(horizontal
        ? { x: xLines[start], y: yLines[lane], X: xLines[end], Y: yLines[lane + 1] }
        : { x: xLines[lane], y: yLines[start], X: xLines[lane + 1], Y: yLines[end] });
      for (let i = start - ROOM_DEPTH; i < end + ROOM_DEPTH; i++) {
        for (let j = lane - 1; j <= lane + 1; j++) {
          const cell = horizontal ? i + j * cols : j + i * cols;
          const inRoom = i < start || i >= end;
          if (inRoom || j === lane) rooms[cell] = corridors.length;
          if (!inRoom && j === lane) halls[cell] = 1;
          if (!inRoom && j !== lane) recess[cell] = 1;
        }
      }
    }
  }
  return { rooms, halls, recess, corridors };
}

function shuffle(list, random) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Wilson's algorithm builds winding branches without leaving accidental
// shortcuts. A walk that revisits a cell overwrites its previous exit.
// Following those exits back to the tree discards the loop.
function carvePassages({ cols, rows, segments }, passages, regions, mask, random) {
  const neighbours = Array.from({ length: cols * rows }, () => []);
  const components = new CellComponents(neighbours.length);
  for (const i of passages) {
    const { a, b } = segments[i];
    neighbours[a].push(i);
    neighbours[b].push(i);
    components.join(a, b);
    mask[i] = 1;
  }

  // Room walls or a manual edit can split the free cells into islands.
  // Seed each island separately, then connect them at the room doors.
  const visited = new Uint8Array(neighbours.length);
  const exit = new Uint32Array(neighbours.length);
  const other = (i, k) => segments[i].a === k ? segments[i].b : segments[i].a;
  for (let k = 0; k < neighbours.length; k++) visited[components.root(k)] = 1;
  // Bound the work if an unlucky walk keeps returning to a loop.
  // The remaining edges can still join the forest without a shortcut.
  let budget = 80 * passages.length;
  for (let start = 0; start < neighbours.length; start++) {
    let k = start;
    while (!visited[k]) {
      if (--budget < 0) {
        for (const i of shuffle(passages, random)) {
          const { a, b } = segments[i];
          if (regions.join(a, b)) mask[i] = 0;
        }
        return;
      }
      const options = neighbours[k];
      exit[k] = options[Math.floor(random() * options.length)];
      k = other(exit[k], k);
    }
    k = start;
    while (!visited[k]) {
      visited[k] = 1;
      const i = exit[k], next = other(i, k);
      mask[i] = 0;
      regions.join(k, next);
      k = next;
    }
  }
  for (const i of passages) {
    if (mask[i] && random() < EXTRA_OPENING) mask[i] = 0;
  }
}

// Stagger two-cell partitions from opposite sides. They keep the frame
// from becoming a shortcut that bypasses the turns inside the maze.
function edgePartitions(cols, rows, random) {
  function offsets(span) {
    const faces = new Set();
    for (let i = 2; i <= span - 2; i += 3 + Math.floor(random() * 3)) faces.add(i);
    return faces;
  }
  const bottom = offsets(cols), top = offsets(cols);
  const left = offsets(rows), right = offsets(rows);
  return (a, b) => {
    const x = b % cols, y = Math.floor(b / cols);
    if (b === a + 1) return (y < 2 && bottom.has(x)) || (y >= rows - 2 && top.has(cols - x));
    return (x < 2 && left.has(y)) || (x >= cols - 2 && right.has(rows - y));
  };
}

export function carve(grid, random, { start, goal, blocked } = {}) {
  const { cols, rows, segments } = grid;
  const regions = new CellComponents(cols * rows);
  const mask = new Uint8Array(segments.length);
  const { rooms, halls, recess, corridors } = districts(grid, random);
  const partition = edgePartitions(cols, rows, random);
  const passages = [], sides = [], borders = [], jambs = [], rails = [];
  for (let i = 0; i < segments.length; i++) {
    if (blocked?.[i]) continue;
    const { a, b } = segments[i];
    const entrance = (a === start && b === start + 1) || (b === goal && a === goal - cols);
    if (rooms[a] && rooms[a] === rooms[b]) {
      regions.join(a, b);
    } else if (halls[a] || halls[b]) {
      rails.push(i);
    } else if ((rooms[a] || rooms[b]) && (recess[a] || recess[b])) {
      jambs.push(i);
    } else if (entrance) {
      regions.join(a, b);
    } else if (partition(a, b)) {
      borders.push(i);
    } else if (rooms[a] || rooms[b]) {
      sides.push(i);
    } else {
      passages.push(i);
    }
  }

  carvePassages(grid, passages, regions, mask, random);
  // Connect the maze before opening the room perimeters. Leave each
  // doorway intact unless a manual edit has blocked every other exit.
  for (const group of [sides, borders, jambs, rails]) {
    for (const i of shuffle(group, random)) {
      const { a, b } = segments[i];
      if (regions.join(a, b)) continue;
      if (group !== sides || random() >= EXTRA_OPENING) mask[i] = 1;
    }
  }
  return { mask, halls, corridors };
}

export function connect(grid, mask, blocked, extras) {
  const links = Array.from({ length: grid.cols * grid.rows }, () => []);
  grid.segments.forEach(({ a, b }, i) => {
    if (mask[i] || blocked?.[i]) return;
    links[a].push(b);
    links[b].push(a);
  });
  return { ...grid, mask, links, blocked, extras };
}
