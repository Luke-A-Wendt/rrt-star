import { driveMaps } from './driveMaps.js';
import { dimensions, mapId, mapKey } from './mapLabels.js';
import { courseOnWalls, randomCourse } from './randomPoses.js';
import { driverPose } from './planner/waypoints.js';
import { seededRandom } from './seededRandom.js';
import { COURSE, INTERACTION, LIMITS, SIMULATION } from './settings.js';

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
    field.oninput = field.onchange = () => this.render();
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
    this.landscape = false;
    this.revision = 0;
    this.preferences = { goalCount: COURSE.goalsPerMaze };
    this.onMapChange = onMapChange;
    const initialMap = new URLSearchParams(location.search).get('map');
    this.load(mapKey(initialMap, driveMaps));

    const resize = step => {
      const map = MAP_ORDER[MAP_ORDER.indexOf(this.drive.map) + step];
      if (!map) return;
      if (!this.load(map)) return;
      onMapChange();
      this.updateAddress();
    };
    this.smaller.onclick = () => resize(-1);
    this.larger.onclick = () => resize(1);
  }

  // A size or count change creates one complete random course. The
  // stock walls provide a fallback if carving runs out of attempts.
  load(map, course) {
    if (!course) {
      const board = driveMaps[map];
      const { clearance } = this.preferences;
      const poseCount = this.preferences.goalCount + 1;
      const previous = this.drive?.map === map ? this.drive : board;
      const args = [board, previous.walls, previous.poses, Math.random, clearance, poseCount];
      course = randomCourse(...args) ?? courseOnWalls(...args)
        ?? courseOnWalls(board, board.walls, board.poses, seededRandom(42), clearance, poseCount);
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

  setGoalCount(count) {
    const previous = this.preferences.goalCount;
    if (count === previous) return;
    this.preferences.goalCount = count;
    if (this.load(this.drive.map)) this.onMapChange();
    else this.preferences.goalCount = previous;
  }

  setLandscape(landscape) {
    this.landscape = landscape;
    this.updateMapLabel();
  }

  updateMapLabel() {
    const { map } = this.drive;
    const index = MAP_ORDER.indexOf(map);
    const label = dimensions(driveMaps[map], this.landscape);
    this.size.textContent = label;
    this.smaller.disabled = index === 0;
    this.larger.disabled = index === MAP_ORDER.length - 1;
    this.smaller.title = (this.smaller.disabled ? 'Smallest map' : 'Decrease map size') + ' · Currently ' + label;
    this.larger.title = (this.larger.disabled ? 'Largest map' : 'Increase map size') + ' · Currently ' + label;
  }

  updateAddress() {
    const url = new URL(location.href);
    url.searchParams.set('map', mapId(driveMaps[this.drive.map]));
    try {
      history.replaceState(null, '', url);
    } catch {
      // Some embedded pages cannot update the address. Keep the map playable.
    }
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
    this.slider.field.value = Math.log2(value);
    this.slider.render();
  }

  configure(changes) {
    Object.assign(this.preferences, changes);
    this.drive = { ...this.drive, ...changes };
  }

  newCourse(state) {
    return this.drive.wallEdit !== state.wallEdit;
  }

  shuffle(state) {
    const next = randomCourse(driveMaps[state.map], state.fixedWalls, state.waypoints ?? state.poses,
      Math.random, this.drive.clearance, this.preferences.goalCount + 1);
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
    nudge(poses[index], driveMaps[state.map], event, this.landscape, state.limits?.min);
    this.drive = { ...this.drive, poses, edit: ++this.revision };
  }
}

export function poseControls(element, spec, onMapChange) {
  return new PlannerControls(element, spec, onMapChange);
}
