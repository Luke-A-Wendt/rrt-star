import { POINT } from './fleet.js';
import { driveMaps } from './driveMaps.js';
import { boardForWalls, gridBoard, minimumGridSize } from './mazeScale.js';
import { vehicleDefaults } from './vehicleDefaults.js';
import { layoutOf } from './metricWalls.js';
import { dimensions } from './mapLabels.js';
import { gridSquareMetres } from './render/board.js';
import { randomCourse } from './randomPoses.js';
import { driverPose } from './planner/waypoints.js';
import { seededRandom } from './seededRandom.js';
import { COURSE, GRID_SIZES, INTERACTION, LIMITS, SIMULATION, SWITCH_DEFAULTS } from './settings.js';

const MAP_ORDER = Object.keys(driveMaps);
const FRACTIONS = ['⅛', '¼', '½'];

// Compensate for the clockwise view rotation when moving a marker.
// Shift + arrow still turns the heading by the same signed angle.
const LANDSCAPE_KEYS = {
  ArrowRight: 'ArrowUp', ArrowLeft: 'ArrowDown',
  ArrowUp: 'ArrowLeft', ArrowDown: 'ArrowRight',
};

class CurvatureSlider {
  constructor(field, output, specification) {
    this.field = field;
    this.output = output;
    const [, min, max, , initial, unit] = specification;
    this.unit = unit;
    field.min = Math.log2(min);
    field.max = Math.log2(max);
    field.defaultValue = field.value = Math.log2(initial);
    this.render();
  }

  get value() {
    return 2 ** Number(this.field.value);
  }

  render() {
    const { field } = this;
    const exponent = Number(field.value);
    const label = exponent < 0 ? FRACTIONS[exponent + FRACTIONS.length] : String(this.value);
    const percent = 100 * (exponent - field.min) / (field.max - field.min);
    this.output.textContent = label + this.unit;
    field.setAttribute('aria-valuetext', this.value + ' per meter');
    field.style.setProperty('--fill', percent + '%');
  }
}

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
  constructor(element, spec, onMapChange) {
    this.slider = new CurvatureSlider(element('field'), element('field-v'), spec.knobs[0]);
    this.smaller = element('map-decrease');
    this.larger = element('map-increase');
    this.size = element('map-size');
    this.gridDistance = element('grid-distance');
    this.landscape = false;
    this.revision = 0;
    this.preferences = {
      ...SWITCH_DEFAULTS, goalCount: COURSE.goalsPerMaze, vehicle: POINT.key, ...vehicleDefaults(POINT.key),
    };
    this.slider.field.oninput = this.slider.field.onchange = () => this.setCurvature(this.slider.value);
    this.onMapChange = onMapChange;
    this.load(COURSE.defaultMap);
    // Old links stored a fixed map size. Grid-relative levels are local to a run.
    if (new URLSearchParams(location.search).has('map')) {
      try {
        const url = new URL(location.href);
        url.searchParams.delete('map');
        history.replaceState(history.state, '', url);
      } catch {
        // Embedded pages may not be able to clean up an old address.
      }
    }

    const resize = step => {
      const map = MAP_ORDER[MAP_ORDER.indexOf(this.drive.map) + step];
      if (map && this.load(map)) onMapChange();
    };
    this.smaller.onclick = () => resize(-1);
    this.larger.onclick = () => resize(1);
  }

  load(map, course) {
    if (!course) {
      const board = driveMaps[map];
      const { clearance, vehicle, gridSize } = this.preferences;
      const poseCount = this.preferences.goalCount + 1;
      const previous = this.drive?.map === map ? this.drive : board;
      // Compare against the last generated layout, but leave any custom
      // obstacles behind when selecting a different vehicle.
      const switching = this.drive && vehicle !== this.drive.vehicle;
      const walls = switching ? previous.walls.filter(layoutOf) : previous.walls;
      const generate = random => randomCourse(board, walls, previous.poses,
        random, clearance, poseCount, vehicle, gridSize);
      course = generate(Math.random) ?? generate(seededRandom(42));
      if (!course) return false;
    }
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

  mapDimensions(gridSize) {
    return dimensions(gridBoard(driveMaps[this.drive.map], gridSize), this.landscape);
  }

  updateMapLabel() {
    const { map } = this.drive;
    const index = MAP_ORDER.indexOf(map);
    const board = boardForWalls(driveMaps[map], this.drive.walls);
    const label = dimensions(board, this.landscape);
    const distance = gridSquareMetres(board.scale) + ' m';
    if (this.gridDistance.textContent !== distance) this.gridDistance.textContent = distance;
    this.size.textContent = label;
    this.smaller.disabled = index === 0;
    this.larger.disabled = index === MAP_ORDER.length - 1;
    const description = distance + ' per overview square · ' + label;
    this.smaller.title = (this.smaller.disabled ? 'Minimum grid size' : 'Decrease grid size') + ' · ' + description;
    this.larger.title = (this.larger.disabled ? 'Maximum grid size' : 'Increase grid size') + ' · ' + description;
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
    return this.slider.value;
  }

  setCurvature(value) {
    this.configure({curvature:value});
  }

  renderCurvature() {
    this.slider.field.value = Math.log2(this.preferences.curvature);
    this.slider.render();
  }

  configure(changes, resetMap = false) {
    const previous = this.preferences;
    const next = { ...previous, ...changes };
    const { vehicle, goalCount } = next;
    const switching = vehicle !== previous.vehicle;
    if (switching) Object.assign(next, vehicleDefaults(vehicle));
    if (!GRID_SIZES.includes(next.gridSize) || next.gridSize < minimumGridSize(vehicle, next.clearance)) return false;
    // Grid edits keep the level. A fresh vehicle always starts at level one.
    const map = switching || resetMap ? COURSE.defaultMap : this.drive.map;
    this.preferences = next;
    if (!switching && map === this.drive.map && goalCount === previous.goalCount && next.gridSize === previous.gridSize) {
      this.drive = { ...this.drive, ...changes };
      if ('curvature' in changes) this.renderCurvature();
      return true;
    }

    // Install a validated maze and its settings together, even in manual mode.
    if (!this.load(map)) {
      this.preferences = previous;
      return false;
    }
    this.renderCurvature();
    if (switching) this.onVehicleChange?.();
    this.onMapChange();
    return true;
  }

  newCourse(state) {
    return this.drive.wallEdit !== state.wallEdit;
  }

  shuffle(state) {
    const { goalCount, vehicle, gridSize } = this.preferences;
    const next = randomCourse(driveMaps[state.map], state.fixedWalls, state.waypoints ?? state.poses,
      Math.random, this.drive.clearance, goalCount + 1, vehicle, gridSize);
    if (!next) return false;
    this.load(state.map, next);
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

export function poseControls(element, spec, onMapChange) {
  return new PlannerControls(element, spec, onMapChange);
}
