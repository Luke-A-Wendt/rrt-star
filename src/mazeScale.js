// Obstacle spacing is measured between wall centerlines.
// Older wall snapshots can still carry their original physical dimensions.
import { BASE_WIDTH, BASE_HEIGHT, COURSE, DEFAULT_PPM, GRID_SIZES, LIMITS, WALL_GRID, WALL_THICKNESS } from './settings.js';
import { vehicleDefaults } from './vehicleDefaults.js';
import { construction } from './construction.js';
import { layoutOf } from './metricWalls.js';
import { KNOT_BUFFER } from './steering/vehicleSweep.js';

// A pair of parallel wall centerlines leaves one wall thickness less
// than their pitch. The straight vehicle must clear both inside faces.
// Use the solver's strict contact test, including at an exact slider tick.
export function minimumPitch(vehicle, clearance = LIMITS.wallClearance) {
  const model = construction(vehicle);
  const required = WALL_THICKNESS + (model?.width ?? 0) + 2 * (clearance + (model ? KNOT_BUFFER : 0));
  const ticks = Math.floor(required / COURSE.gridStep + 1e-9) + 1;
  return Math.max(COURSE.minGridSize, Number((ticks * COURSE.gridStep).toFixed(1)));
}

export function minimumGridSize(vehicle, clearance) {
  const required = minimumPitch(vehicle, clearance);
  return GRID_SIZES.find(size => size >= required) ?? Infinity;
}

export function mazePitch(vehicle) {
  return vehicleDefaults(vehicle).gridSize;
}

function frame(width) {
  const scale = width / BASE_WIDTH;
  return {width, height: Math.round(BASE_HEIGHT * scale * 100) / 100,
    scale, ppm: DEFAULT_PPM / scale};
}

// The overview always spans the same number of squares. Wall spacing
// determines which partitions fit inside this frame, never its size.
export function overviewBoard(square) {
  return frame(BASE_WIDTH * square);
}

// Generated walls carry the lattice that made them. Use its physical
// bounds for drawing, input and collision checks even after a shallow copy.
export function boardForWalls(base, walls) {
  const grid = walls && (layoutOf(walls) ?? layoutOf(walls.find(layoutOf)));
  if (!grid?.pitch) return base;
  const width = Math.round(grid.xLines.at(-1) * 100) / 100;
  return width === base.width ? base : frame(width);
}

// The first template spans 6 × 8.5 pitches. Keep the same footprint
// in cells at each level, without rescaling vehicles, walls or clearance.
export function gridBoard(base, pitch) {
  if (pitch === WALL_GRID) return base;
  return frame(Math.round(base.width * pitch / WALL_GRID * 100) / 100);
}
