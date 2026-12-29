// Map order is also the order of the size button. All scales use the same
// physical grid. IDs are kept stable for bookmarks and saved scenarios.
import { BASE_WIDTH, BASE_HEIGHT, DEFAULT_PPM, WALL_GRID, WALL_THICKNESS } from './settings.js';
import { laneCentres } from './guideLayout.js';
import { seededRandom } from './seededRandom.js';
import { carve, connect } from './courseLayout.js';
import { buildWalls, wallRect } from './metricWalls.js';

export const pitch = WALL_GRID;
export const thickness = WALL_THICKNESS;
// Stock courses feature connected departures and room for the final turn.
const LAYOUT_SEEDS = { 1: 949, 2: 11, 4: 7, 8: 49, 16: 67 };
const MAP_KEYS = ['rooms', 'maze', 'yard', 'citadel', 'labyrinth'];
const round = metres => Math.round(metres * 100) / 100;

// These rectangles are tap targets for the optional manual editor.
// Generated barriers use only the connectivity of the faces.
function segment(x, y, vertical, a, b, width, height) {
  const line = [x, y, x + (vertical ? 0 : 1), y + (vertical ? 1 : 0)]
    .map(cell => Math.round(cell * pitch));
  const rect = wallRect({ width, height }, ...line);
  const key = (vertical ? 'v' : 'h') + x + ',' + y;
  return { a, b, rect, key };
}

function buildGrid(cols, rows, width, height) {
  const segments = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const cell = x + y * cols;
      if (x) segments.push(segment(x, y, true, cell - 1, cell, width, height));
      if (y) segments.push(segment(x, y, false, cell - cols, cell, width, height));
    }
  }
  return segments;
}

function initialPoses(scale, samples, start, goal) {
  if (scale === 1) return [{ x: 3, y: 3, h: 0 }, { x: 17.25, y: 25.4, h: 270 }];
  const departure = scale === 2 ? 90 : 0;
  const arrival = scale === 4 ? 90 : scale === 8 ? 180 : 0;
  return [
    { x: samples[start][0], y: samples[start][1], h: departure },
    { x: samples[goal][0], y: samples[goal][1], h: arrival },
  ];
}

function boardFor(scale) {
  const width = BASE_WIDTH * scale;
  const height = round(BASE_HEIGHT * scale);
  const cols = Math.floor(width / pitch);
  const rows = Math.floor(height / pitch);
  const segments = buildGrid(cols, rows, width, height);
  const inset = Math.floor(scale / 4);
  const start = inset + inset * cols;
  const goal = cols * rows - 1 - start;
  const grid = { cols, rows, origin: 0, dx: pitch, dy: pitch, segments };
  const random = seededRandom(LAYOUT_SEEDS[scale]);
  const lanes = laneCentres(grid);
  const { samples } = lanes;
  const poses = initialPoses(scale, samples, start, goal);
  const layout = { ...grid, ...lanes };
  const { mask, halls, corridors } = carve(layout, random, { start, goal });
  const lattice = connect({ ...layout, halls, corridors }, mask);
  // Size labels and bookmarks need only the dimensions. Generate the
  // walls and the matching passage graph together on first use.
  let walls;
  function generate() {
    if (walls) return;
    walls = buildWalls(board, lattice);
  }
  const board = {
    scale, poses, samples, width, height, ppm: DEFAULT_PPM / scale,
    get walls() { generate(); return walls; },
    get lattice() { generate(); return lattice; },
  };
  return board;
}

export const driveMaps = Object.fromEntries(MAP_KEYS.map((key, i) => [key, boardFor(2 ** i)]));
export const mapTitles = Object.fromEntries(MAP_KEYS.map(key => {
  const { width, height } = driveMaps[key];
  return [key, width + ' × ' + height + ' m'];
}));
