// Browser entry point. One eligible animation frame runs one fixed solver
// step, paints the result and samples the frame cost for the node budget.
import { driveTree } from './driveTree.js';
import { poseControls } from './poseControls.js';
import { SpecimenEngine } from './specimens.js';
import { AutoPopulation, FramePacer } from './auto-population.js';
import { INTERACTION, SIMULATION } from './settings.js';
import { sizeCanvases } from './mapView.js';
import { PlannerSettings } from './ui/PlannerSettings.js';
import { VehiclePicker } from './ui/VehiclePicker.js';
import { PathPlots } from './ui/PathPlots.js';
import { CourseLoop } from './ui/CourseLoop.js';
import { markerCursor } from './planner/gestures.js';
import { PointerQueue, mapPoint } from './ui/PointerQueue.js';

const FPS = SIMULATION.framesPerSecond;

class PlannerApp {
  constructor(element) {
    this.canvas = element('particles');
    this.overlay = element('overlay');
    this.notice = element('notice');
    this.startup = element('startup');
    this.engine = new SpecimenEngine(this.canvas, driveTree);
    this.pacer = new FramePacer();
    this.population = new AutoPopulation();
    this.desired = driveTree.start;
    this.lastFrame = 0;
    this.pointer = new PointerQueue(this.overlay, () => this.engine.state?.view,
      factor => this.engine.camera.zoomBy(this.engine.state.vehicle, factor));
    this.plots = new PathPlots(element);
    this.controls = poseControls(element, () => this.courseChanged(),
      message => this.showNotice(message));
    this.vehiclePicker = new VehiclePicker(element, this.controls, () =>
      this.showNotice('Could not generate a clear maze for this vehicle.'));
    this.config = new PlannerSettings(element, this.controls, this.plots);
    this.courses = new CourseLoop(this.controls, () => this.courseChanged());
    this.frame = now => this.tick(now).catch(error => this.fail(error));

    this.overlay.addEventListener('pointermove', event => {
      const state = this.engine.state;
      if (event.pointerType === 'touch' || !state?.view) return;
      this.overlay.style.cursor = markerCursor(state, mapPoint(this.overlay, event, state.view));
    });
    this.overlay.addEventListener('pointerup', () => { this.overlay.style.cursor = ''; });
    this.overlay.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      this.controls.key(event, this.engine.state);
    });
    document.addEventListener('visibilitychange', () => {
      this.pointer.clear();
      this.resetClock();
    });
  }

  syncMapSize() {
    const focus = this.plots.open;
    const landscape = sizeCanvases(this.canvas, this.overlay, devicePixelRatio || 1, focus);
    if (landscape !== this.controls.landscape || focus !== this.engine.focus) {
      // A single gesture must never mix two projections.
      this.pointer.clear();
      this.controls.setLandscape(landscape);
      this.engine.focus = focus;
      this.engine.landscape = landscape;
    }
  }

  resetClock() {
    this.pacer.reset();
    this.population.reset();
    this.lastFrame = 0;
    this.courses.reset();
  }

  courseChanged() {
    this.pointer.clear();
    this.resetClock();
    this.notice.hidden = true;
  }

  showNotice(message) {
    clearTimeout(this.noticeTimer);
    this.notice.textContent = message;
    this.notice.hidden = false;
    this.noticeTimer = setTimeout(() => { this.notice.hidden = true; }, INTERACTION.noticeMs);
  }

  settings() {
    return {
      seed: SIMULATION.seed,
      dt: 1 / FPS,
      populationTarget: this.desired,
      options: this.controls.options(this.plots.open),
      a: this.controls.curvature(),
      b: this.controls.preferences.curvatureRate ?? driveTree.knobs[1][4],
    };
  }

  async start() {
    this.syncMapSize();
    await this.engine.initialize(driveTree.max, this.settings());
    this.plots.update(this.engine.state);
    requestAnimationFrame(this.frame);
  }

  async tick(now) {
    if (!document.hidden && !this.vehiclePicker.open && this.pacer.ready(now, FPS)) {
      this.syncMapSize();
      const trigger = this.courses.advance(now, this.engine.state, this.pointer.busy);
      const stats = await this.engine.step({
        ...this.settings(), pointer: this.pointer.consume(), trigger,
      });
      this.syncDisplay();
      this.adjustPopulation(now, stats.completionMs);
      this.startup.hidden = true;
    }
    requestAnimationFrame(this.frame);
  }

  syncDisplay() {
    const state = this.engine.state;
    this.plots.update(state);
    const previous = this.config.message;
    this.config.update(state);
    if (state.placementBlocked) {
      this.showNotice('Keep all poses in connected free space.');
    } else if (this.config.message && previous !== this.config.message) {
      this.showNotice(this.config.message);
    } else if (previous && !this.config.message) {
      this.notice.hidden = true;
    }
  }

  adjustPopulation(now, workMs) {
    if (this.lastFrame) {
      const decision = this.population.observe({
        intervalMs: now - this.lastFrame, workMs, count: this.desired,
        min: SIMULATION.minimumNodes, max: driveTree.max, target: FPS,
      });
      if (decision) this.desired = decision.count;
    }
    this.lastFrame = now;
  }

  fail(error) {
    console.error(error);
    this.startup.hidden = false;
    this.startup.textContent = 'Planner unavailable. Reload to try again.';
  }
}

const app = new PlannerApp(id => document.getElementById(id));
app.start().catch(error => app.fail(error));
