// Sliders use physical units. Only this adapter converts speed to the
// reciprocal pace used by the solver. Changing playback never reprices a path.
import { COURSE, COSTS, LIMITS, SEARCH, SIMULATION } from '../settings.js';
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
    this.initial = initial;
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

  reset() {
    this.render(this.initial);
    this.field.oninput();
  }
}

// Preview the new count during a drag. Carve the maze only on release.
function courseSize(element, controls) {
  const field = element('goal-count');
  const output = element('goal-count-v');
  field.min = COURSE.minGoals;
  field.max = COURSE.maxGoals;
  field.value = controls.preferences.goalCount;
  field.oninput = () => {
    const fraction = (Number(field.value) - field.min) / (field.max - field.min);
    field.style.setProperty('--fill', 100 * fraction + '%');
    output.textContent = String(field.value);
  };
  field.onchange = () => {
    controls.setGoalCount(Number(field.value));
    field.value = controls.preferences.goalCount;
    field.oninput();
  };
  field.oninput();
  return () => {
    field.value = COURSE.goalsPerMaze;
    field.onchange();
  };
}

export class PlannerSettings {
  constructor(element, controls, plots) {
    const dialog = element('settings');
    this.warning = element('constraint-warning');
    this.controls = controls;
    const configure = key => value => controls.configure({ [key]: value });
    const speed = (id, key, values = SPEEDS, factor = 1) =>
      new Setting(element, id, values, factor / COSTS[key], ' m/s',
        value => controls.configure({ [key]: factor / value }));

    const curvature = new Setting(element, 'config-k', STEERING, LIMITS.curvature, ' m⁻¹',
      value => controls.setCurvature(value));
    this.playback = new Setting(element, 'sim-speed', PLAYBACK, SIMULATION.playbackRate, '×',
      configure('playback'));
    const sliders = [
      curvature,
      new Setting(element, 'config-rate', STEERING, LIMITS.curvatureRate, ' m⁻²', configure('curvatureRate')),
      new Setting(element, 'config-gap', CLEARANCE, LIMITS.wallClearance, ' m', configure('clearance')),
      speed('speed-forward', 'forwardCost'),
      speed('speed-reverse', 'reverseCost'),
      speed('speed-k', 'curveCost'),
      speed('speed-rate', 'rateCost'),
      speed('speed-wall', 'slow', WALL_SPEEDS, WALL_SPEED_FACTOR),
      new Setting(element, 'shift-time', SHIFT_TIMES, COSTS.shift, ' s', configure('shift')),
      new Setting(element, 'search-samples', SAMPLES, SEARCH.samplesPerFrame, '', configure('samples')),
      this.playback,
    ];
    const resetCount = courseSize(element, controls);
    const trees = element('show-tree'), auto = element('auto-course');
    trees.onchange = () => controls.configure({ tree: trees.checked });
    auto.onchange = () => controls.configure({ autoCourse: auto.checked });
    element('settings-reset').onclick = () => {
      for (const slider of sliders) slider.reset();
      trees.checked = auto.checked = true;
      controls.configure({ tree: true, autoCourse: true, playback: undefined });
      resetCount();
      this.speedShown = null;
    };
    element('settings-toggle').onclick = () => {
      if (plots.open) plots.setOpen(false);
      curvature.render(controls.curvature());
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
    // Follow the automatic map scale until the user chooses a clock rate.
    const speed = this.controls.preferences.playback ?? SIMULATION.playbackRate * state.scale;
    if (speed !== this.speedShown) {
      this.playback.render(speed);
      this.speedShown = speed;
    }
    const blocked = state.blocked.indexOf(true);
    const message = state.overLimit ? 'Paused. Raise the curvature limit or move the arrow.'
      : blocked === 0 ? 'Paused. Reduce wall clearance or move the arrow.'
      : blocked === 1 ? 'Paused. Reduce wall clearance or move the goal.' : '';
    if (message !== this.message) {
      this.message = message;
      this.warning.hidden = !message;
      this.warning.textContent = message;
    }
  }
}
