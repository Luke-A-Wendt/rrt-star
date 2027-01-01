// Sliders use physical units. Only this adapter converts speed to the
// reciprocal pace used by the solver. Changing playback never reprices a path.
import { defaultPlayback } from '../driveMaps.js';
import { mazePitch, minimumGridSize } from '../mazeScale.js';
import { vehicleDefaults } from '../vehicleDefaults.js';
import { construction } from '../construction.js';
import { COURSE, GRID_SIZES, SEARCH, SWITCH_DEFAULTS, WALL_THICKNESS } from '../settings.js';
import { WALL_SPEED_FACTOR } from '../steering/clearance.js';

const STEERING = [0.125, 0.25, 0.5, 1, 2, 4, 8];
const SPEEDS = [0.0625, ...STEERING];
const CLEARANCE = [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
const WALL_SPEEDS = [0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.4, 0.8, 1, 2];
const SHIFT_TIMES = [0, 0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256, 640];
const SAMPLES = [2, 4, 8, 10, 14, 18, 24, 32, 48];
const PLAYBACK = [0.5, 1, 2, 4, 8, 16, 32, 64, 128];

class Setting {
  constructor(element, id, choices, initial, unit, apply) {
    this.field = element(id);
    this.output = element(id + '-v');
    this.unit = unit;
    this.choices = choices.includes(initial) ? choices : [...choices, initial].sort((a, b) => a - b);
    const field = this.field;
    field.min = 0;
    field.max = this.choices.length - 1;
    field.step = 1;
    field.oninput = field.onchange = () => {
      const value = this.choices[Number(field.value)];
      this.render(value);
      apply(value);
    };
    this.render(initial);
  }

  render(value) {
    const index = this.choices.indexOf(value);
    this.field.value = index;
    this.field.style.setProperty('--fill', 100 * index / (this.choices.length - 1) + '%');
    const label = value + this.unit;
    this.output.textContent = label;
    this.field.setAttribute('aria-valuetext', label);
  }
}

// Preview a course setting during a drag. Carve the maze only on release.
function courseSlider(element, id, min, max, format, commit, preview) {
  const field = element(id);
  const output = element(id + '-v');
  field.min = min;
  field.max = max;
  field.step = 1;
  function render(value) {
    field.value = value;
    field.style.setProperty('--fill', 100 * (value - min) / (max - min) + '%');
    output.textContent = format(value);
    field.setAttribute('aria-valuetext', output.textContent);
  }
  field.oninput = () => {
    const value = Number(field.value);
    render(value);
    preview?.(value);
  };
  field.onchange = () => commit(Number(field.value));
  return render;
}

const metres = value => value + ' m';

function bindSwitches(element, controls) {
  const switches = {
    tree: element('show-tree'),
    showOptimalPath: element('show-optimal-path'),
    showDrivenPath: element('show-driven-path'),
    autoCourse: element('auto-course'),
  };
  const goalOptions = element('goal-count-options');
  function render() {
    for (const [key, field] of Object.entries(switches)) {
      field.checked = controls.preferences[key];
    }
    goalOptions.hidden = !switches.autoCourse.checked;
  }
  for (const [key, field] of Object.entries(switches)) {
    field.onchange = () => {
      controls.configure({ [key]: field.checked });
      render();
    };
  }
  render();
  return render;
}

export class PlannerSettings {
  constructor(element, controls, plots) {
    const dialog = element('settings');
    this.warning = element('constraint-warning');
    this.controls = controls;
    const refresh = [];
    function bind(id, key, choices, unit, fallback, factor) {
      const convert = value => factor === undefined ? value : factor / value;
      const read = () => convert(controls.preferences[key] ?? fallback);
      const slider = new Setting(element, id, choices, read(), unit,
        value => controls.configure({[key]:convert(value)}));
      refresh.push(() => slider.render(read()));
    }
    bind('config-k', 'curvature', STEERING, ' m⁻¹');
    bind('config-rate', 'curvatureRate', STEERING, ' m⁻²');
    bind('speed-forward', 'forwardCost', SPEEDS, ' m/s', undefined, 1);
    bind('speed-reverse', 'reverseCost', SPEEDS, ' m/s', undefined, 1);
    bind('speed-k', 'curveCost', SPEEDS, ' m/s', undefined, 1);
    bind('speed-rate', 'rateCost', SPEEDS, ' m/s', undefined, 1);
    bind('speed-wall', 'slow', WALL_SPEEDS, ' m/s', undefined, WALL_SPEED_FACTOR);
    bind('shift-time', 'shift', SHIFT_TIMES, ' s');
    bind('search-samples', 'samples', SAMPLES, '', SEARCH.samplesPerFrame);
    this.playback = new Setting(element, 'sim-speed', PLAYBACK,
      controls.preferences.playback ?? defaultPlayback(controls.drive.map), '×',
      playback => controls.configure({playback}));

    const gridDefault = element('grid-default');
    const gridModel = element('grid-model');
    const gridMinimum = element('grid-minimum');
    element('grid-maximum').textContent = metres(COURSE.maxGridSize);
    const gridMap = element('grid-map');
    const gridHint = element('grid-hint');
    const normalHint = gridHint.textContent;
    const gridWarning = element('grid-warning');
    function gridFeedback(warning = '', preview = '') {
      gridHint.hidden = !!(warning || preview);
      gridMap.hidden = !preview;
      gridMap.textContent = preview;
      gridWarning.hidden = !warning;
      gridWarning.textContent = warning;
    }
    function fitWarning({vehicle, gridSize, clearance}) {
      const minimum = minimumGridSize(vehicle, clearance);
      return gridSize < minimum
        ? 'Grid too small. Use at least ' + metres(minimum) + ' for ' + clearance +
          ' m clearance on each side and ' + WALL_THICKNESS + ' m walls.'
        : '';
    }
    const gap = new Setting(element, 'config-gap', CLEARANCE, controls.preferences.clearance, ' m',
      clearance => applyCourse({clearance}));
    const renderGrid = courseSlider(element, 'config-grid', 0, GRID_SIZES.length - 1,
      index => metres(GRID_SIZES[index]), index => applyCourse({gridSize:GRID_SIZES[index]}),
      index => {
        const gridSize = GRID_SIZES[index];
        const warning = fitWarning({...controls.preferences, gridSize});
        const preview = !warning && gridSize !== controls.preferences.gridSize
          ? 'Map size · ' + controls.mapDimensions(gridSize) : '';
        gridFeedback(warning, preview);
      });
    const renderCount = courseSlider(element, 'goal-count', COURSE.minGoals, COURSE.maxGoals,
      String, goalCount => applyCourse({goalCount}));
    function renderCourse() {
      const {gridSize, vehicle, goalCount, clearance} = controls.preferences;
      gap.render(clearance);
      renderGrid(GRID_SIZES.indexOf(gridSize));
      renderCount(goalCount);
      const model = construction(vehicle);
      gridModel.textContent = model
        ? 'Vehicle ' + model.length.toFixed(2) + ' m long × ' + model.width.toFixed(model.width < .2 ? 3 : 2) + ' m wide.'
        : 'Point has zero width.';
      gridMinimum.textContent = metres(minimumGridSize(vehicle, clearance));
      gridDefault.textContent = metres(mazePitch(vehicle));
      gridHint.textContent = gridSize === controls.preferredPitch ? normalHint :
        'Obstacle spacing adjusted from ' + metres(controls.preferredPitch) + ' to fit this grid.';
    }
    function applyCourse(changes, {resetMap = false} = {}) {
      const warning = fitWarning({...controls.preferences, ...changes});
      const accepted = !warning && controls.configure(changes, resetMap);
      renderCourse();
      const message = accepted ? '' :
        warning || 'Couldn’t place the driver and goals in this maze. Try a larger map or fewer goals.';
      gridFeedback(message);
      return accepted;
    }
    const renderSwitches = bindSwitches(element, controls);
    const renderAll = () => {
      gridFeedback();
      renderSwitches();
      renderCourse();
      for (const render of refresh) render();
      this.speedShown = controls.preferences.playback ?? defaultPlayback(controls.drive.map);
      this.playback.render(this.speedShown);
    };
    controls.onVehicleChange = renderAll;
    renderAll();
    element('settings-reset').onclick = () => {
      if (applyCourse({
        ...SWITCH_DEFAULTS, playback:undefined, samples:SEARCH.samplesPerFrame,
        goalCount:COURSE.goalsPerMaze, ...vehicleDefaults(controls.preferences.vehicle),
      }, {resetMap:true})) renderAll();
    };
    element('settings-toggle').onclick = () => {
      if (plots.open) plots.setOpen(false);
      renderAll();
      dialog.showModal();
    };
    element('settings-close').onclick = () => dialog.close();
    dialog.onclick = event => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    };
  }

  update(state) {
    const speed = this.controls.preferences.playback ?? defaultPlayback(state.map);
    if (speed !== this.speedShown) {
      this.playback.render(speed);
      this.speedShown = speed;
    }
    const blocked = state.blocked.indexOf(true);
    const message = blocked === 0 ? 'Paused. Reduce wall clearance or move the driver.'
      : blocked === 1 ? 'Paused. Reduce wall clearance or move the goal.' : '';
    if (message !== this.message) {
      this.message = message;
      this.warning.hidden = !message;
      this.warning.textContent = message;
    }
  }
}
