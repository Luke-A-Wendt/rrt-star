// Each template defines a maze density at the reference wall spacing.
// The same template may be used at several overview scales.
import { BASE_WIDTH, BASE_HEIGHT, DEFAULT_PPM, SIMULATION, WALL_GRID, WALL_THICKNESS, WALL_INSET } from './settings.js';
import { laneCentres } from './guideLayout.js';
import { seededRandom } from './seededRandom.js';
import { carve, connect } from './courseLayout.js';
import { buildWalls, wallRect } from './metricWalls.js';

export const pitch = WALL_GRID;
export const thickness = WALL_THICKNESS;
// Stock courses feature connected departures and room for the final turn.
const LAYOUT_SEEDS = { 1: 949, 2: 11, 4: 7, 8: 80, 16: 74 };
const MAP_KEYS = ['rooms', 'maze', 'yard', 'citadel', 'labyrinth'];
// Limit fine snap grids to the cell count of the largest stock template.
const MAX_LEVEL = 2 ** (MAP_KEYS.length - 1);
const MAX_COLS = Math.floor(BASE_WIDTH * MAX_LEVEL / pitch);
const MAX_ROWS = Math.floor(BASE_HEIGHT * MAX_LEVEL / pitch);

// These rectangles are tap targets for the optional manual editor.
// Generated barriers use only the connectivity of the faces.
function segment(board, grid, x, y, vertical, a, b) {
  const { xLines, yLines } = grid;
  const rect = wallRect(board, xLines[x], yLines[y],
    xLines[vertical ? x : x + 1], yLines[vertical ? y + 1 : y]);
  const key = (vertical ? 'v' : 'h') + x + ',' + y;
  return { a, b, rect, key };
}

// Use the selected spacing on both axes. Center the lattice in the
// fixed frame. Any fractional remainder belongs at the perimeter.
export function obstacleGrid(board, spacing) {
  const { width, height } = board;
  const stock = spacing === undefined;
  const step = spacing ?? pitch;
  if (!Number.isFinite(step) || step <= 0) throw new RangeError('Invalid obstacle pitch');
  // On fine grids, leave room for the thicker perimeter at both ends.
  const inset = !stock && step < 2 * (WALL_INSET + 1) ? WALL_INSET - thickness / 2 : 0;
  const count = span => Math.max(1, Math.floor((span - 2 * inset) / step + 1e-9));
  const fullCols = count(width), fullRows = count(height);
  const lanes = laneCentres({ cols:fullCols, rows:fullRows, dx:step, dy:step,
    frame:stock ? null : board, maxCols:stock ? Infinity : MAX_COLS, maxRows:stock ? Infinity : MAX_ROWS });
  const cols = lanes.xs.length, rows = lanes.ys.length;
  const segments = [];
  const grid = { cols, rows, dx:step, dy:step, origin:0, pitch:spacing, segments,
    sparse:cols < fullCols || rows < fullRows, ...lanes };
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const cell = x + y * cols;
      if (x) segments.push(segment(board, grid, x, y, true, cell - 1, cell));
      if (y) segments.push(segment(board, grid, x, y, false, cell - cols, cell));
    }
  }
  return grid;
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
  const height = BASE_HEIGHT * scale;
  const layout = obstacleGrid({ width, height });
  const { cols, rows, samples } = layout;
  const inset = Math.floor(scale / 4);
  const start = inset + inset * cols;
  const goal = cols * rows - 1 - start;
  const random = seededRandom(LAYOUT_SEEDS[scale]);
  const poses = initialPoses(scale, samples, start, goal);
  const { mask, halls, corridors } = carve(layout, random, { start, goal });
  const lattice = connect({ ...layout, halls, corridors }, mask);
  // Map size previews need only the dimensions. Generate the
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

// The map level sets the automatic clock for every vehicle.
export function defaultPlayback(map) {
  return SIMULATION.playbackRate * (driveMaps[map]?.scale ?? 1);
}

export const mapTitles = Object.fromEntries(MAP_KEYS.map(key => {
  const { width, height } = driveMaps[key];
  return [key, width + ' × ' + height + ' m'];
}));
