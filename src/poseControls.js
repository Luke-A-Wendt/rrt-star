import { driveMaps } from './driveMaps.js';
import { boardForWalls, minimumGridSize } from './mazeScale.js';
import { DEFAULT_VEHICLE, vehicleDefaults } from './vehicleDefaults.js';
import { layoutOf } from './metricWalls.js';
import { dimensions } from './mapLabels.js';
import { gridSquareMetres } from './render/board.js';
import { randomCourse } from './randomPoses.js';
import { driverPose } from './planner/waypoints.js';
import { seededRandom } from './seededRandom.js';
import {
  COURSE, GRID_SIZES, INTERACTION, LIMITS, MIN_DEFAULT_SQUARE, OVERVIEW_SIZES, SIMULATION, SWITCH_DEFAULTS, WALL_GRID,
} from './settings.js';

const MAP_BY_LEVEL = new Map(Object.entries(driveMaps).map(([key, board]) => [board.scale, key]));
const MAX_LEVEL = Math.max(...MAP_BY_LEVEL.keys());

// Templates set the automatic playback rate. The physical frame is
// specified separately, even beyond the smallest or largest template.
function template(square, pitch) {
  const level = Math.max(1, Math.min(MAX_LEVEL, square * WALL_GRID / pitch));
  return MAP_BY_LEVEL.get(level);
}

function defaultSquare(vehicle) {
  return Math.max(MIN_DEFAULT_SQUARE, vehicleDefaults(vehicle).gridSize / WALL_GRID);
}

// Compensate for the clockwise view rotation when moving a marker.
// Shift + arrow still turns the heading by the same signed angle.
const LANDSCAPE_KEYS = {
  ArrowRight: 'ArrowUp', ArrowLeft: 'ArrowDown',
  ArrowUp: 'ArrowLeft', ArrowDown: 'ArrowRight',
};

function nudge(pose, board, event, landscape, border) {
  const { headingStep, positionStep } = INTERACTION;
  const markerInset = (border ?? LIMITS.border) + (INTERACTION.markerInset - LIMITS.border);
  const key = landscape && !event.shiftKey ? LANDSCAPE_KEYS[event.key] : event.key;
  const sign = ['ArrowUp', 'ArrowRight'].includes(key) ? 1 : -1;
  if (event.shiftKey) {
    pose.h = (pose.h + headingStep * sign + 360) % 360;
    return;
  }
  const axis = ['ArrowUp', 'ArrowDown'].includes(key) ? 'y' : 'x';
  const limit = (axis === 'x' ? board.width : board.height) - markerInset;
  const target = pose[axis] + sign * positionStep;
  pose[axis] = Math.round(100 * Math.max(markerInset, Math.min(limit, target))) / 100;
}

// Submit complete course snapshots to the engine. The revision distinguishes
// deliberate edits from poses the solver updated while the user was dragging.
class PlannerControls {
  constructor(element, onMapChange, onNotice) {
    this.smaller = element('map-decrease');
    this.larger = element('map-increase');
    this.size = element('map-size');
    this.gridDistance = element('grid-distance');
    this.landscape = false;
    this.revision = 0;
    this.preferences = {
      ...SWITCH_DEFAULTS, goalCount: COURSE.goalsPerMaze, vehicle: DEFAULT_VEHICLE, ...vehicleDefaults(DEFAULT_VEHICLE),
    };
    this.onMapChange = onMapChange;
    this.onNotice = onNotice;
    this.load(defaultSquare(DEFAULT_VEHICLE));
    // Grid size is local to a run. Discard legacy map URLs.
    if (new URLSearchParams(location.search).has('map')) {
      try {
        const url = new URL(location.href);
        url.searchParams.delete('map');
        history.replaceState(history.state, '', url);
      } catch {
        // Embedded pages may not be able to clean up an old address.
      }
    }

    this.smaller.onclick = () => this.resize(-1);
    this.larger.onclick = () => this.resize(1);
  }

  resize(step) {
    const square = OVERVIEW_SIZES[OVERVIEW_SIZES.indexOf(this.square) + step];
    if (!square) return;
    if (this.load(square)) this.onMapChange();
    else this.onNotice?.('Couldn’t fit the vehicle and goals at ' + square + ' m per square. Keeping ' + this.square + ' m.');
  }

  load(square, course, preferences = this.preferences) {
    const map = template(square, preferences.gridSize);
    if (!course) {
      const board = driveMaps[map];
      const { clearance, vehicle, gridSize } = preferences;
      const poseCount = preferences.goalCount + 1;
      const previous = this.drive?.map === map ? this.drive : board;
      // Compare against the last generated layout, but leave any custom
      // obstacles behind when selecting a different vehicle.
      const switching = this.drive && vehicle !== this.drive.vehicle;
      const walls = switching ? previous.walls.filter(layoutOf) : previous.walls;
      const generate = random => randomCourse(board, walls, previous.poses,
        random, clearance, poseCount, vehicle, gridSize, square);
      course = generate(Math.random) ?? generate(seededRandom(42));
      if (!course) return false;
    }
    this.preferences = preferences;
    const revision = ++this.revision;
    this.drive = {
      map, poses: course.poses, walls: course.walls, edit: revision, wallEdit: revision,
      travel: true, keepConnected: true, adaptiveGoals: true, compute: 'gpu', ...this.preferences,
    };
    this.updateMapLabel();
    return true;
  }

  setLandscape(landscape) {
    this.landscape = landscape;
    this.updateMapLabel();
  }

  updateMapLabel() {
    const { map } = this.drive;
    const board = boardForWalls(driveMaps[map], this.drive.walls);
    const label = dimensions(board, this.landscape);
    this.square = gridSquareMetres(board.scale);
    const distance = this.square + ' m';
    if (this.gridDistance.textContent !== distance) this.gridDistance.textContent = distance;
    if (this.size.textContent !== label) this.size.textContent = label;
    const index = OVERVIEW_SIZES.indexOf(this.square);
    const step = (button, target, action, boundary) => {
      button.disabled = target === undefined;
      const actionLabel = button.disabled
        ? boundary + ' grid size'
        : action + ' map dimensions to ' + target + ' m per square';
      button.setAttribute('aria-label', actionLabel);
      button.title = button.disabled ? actionLabel : actionLabel + '. Starts a new maze.';
    };
    step(this.smaller, OVERVIEW_SIZES[index - 1], 'Halve', 'Minimum');
    step(this.larger, OVERVIEW_SIZES[index + 1], 'Double', 'Maximum');
  }

  options(plotsOpen = false) {
    if (!plotsOpen) return { drive: this.drive };

    // The follow camera spans the same metres on every map. Slow the base
    // clock without scaling it up on large maps or overwriting preferences.
    const { playbackRate, plotPlaybackFactor } = SIMULATION;
    const playback = Math.min(this.drive.playback ?? playbackRate, playbackRate) * plotPlaybackFactor;
    return { drive: { ...this.drive, playback } };
  }

  curvature() {
    return this.preferences.curvature;
  }

  configure(changes, resetMap = false) {
    const previous = this.preferences;
    const next = { ...previous, ...changes };
    const { vehicle, goalCount } = next;
    const switching = vehicle !== previous.vehicle;
    if (switching) Object.assign(next, vehicleDefaults(vehicle));
    if (!GRID_SIZES.includes(next.gridSize) || next.gridSize < minimumGridSize(vehicle, next.clearance)) return false;
    const square = switching || resetMap ? defaultSquare(vehicle) : this.square;
    const regenerate = switching || square !== this.square ||
      goalCount !== previous.goalCount || next.gridSize !== previous.gridSize;
    if (regenerate) {
      // Install the new maze and its preferences only after successful placement.
      if (!this.load(square, null, next)) return false;
    } else {
      this.preferences = next;
      this.drive = { ...this.drive, ...changes };
    }
    if (switching) this.onVehicleChange?.();
    if (regenerate) this.onMapChange();
    return true;
  }

  newCourse(state) {
    return this.drive.wallEdit !== state.wallEdit;
  }

  shuffle(state) {
    const { goalCount, vehicle, gridSize } = this.preferences;
    const next = randomCourse(driveMaps[state.map], state.fixedWalls, state.waypoints ?? state.poses,
      Math.random, this.drive.clearance, goalCount + 1, vehicle, gridSize, this.square);
    if (!next) return false;
    this.load(this.square, next);
    return true;
  }

  key(event, state) {
    if (!state || !event.key.startsWith('Arrow') || this.newCourse(state)) return;
    event.preventDefault();
    // Multiple keypresses between two frames build on the same pending edit.
    const current = state.edit === this.drive.edit;
    const source = current ? state.waypoints ?? state.poses : this.drive.poses;
    const poses = source.map(pose => ({ ...pose }));
    const index = state.selected === 0 ? 0 : (state.goalIndex ?? 1);
    if (current && index === 0 && state.trip) poses[0] = driverPose(state);
    nudge(poses[index], state.board ?? driveMaps[state.map], event, this.landscape, state.limits?.min);
    this.drive = { ...this.drive, poses, edit: ++this.revision };
  }
}

export function poseControls(element, onMapChange, onNotice) {
  return new PlannerControls(element, onMapChange, onNotice);
}
