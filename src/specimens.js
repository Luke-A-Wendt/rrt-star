// The engine owns persistent state, timing and drawing. The same interface
// supports a live canvas and deterministic simulations with rendering disabled.
import { MagicPool } from './magic-pool.js';
import { FollowCamera } from './followCamera.js';
import { MapView } from './mapView.js';
import { driveTree } from './driveTree.js';
import { driveGpu } from './driveGpu.js';
import { SIMULATION, VIEW_HEIGHT, VIEW_WIDTH } from './settings.js';
import { seededRandom } from './seededRandom.js';

const STANDALONE_SEED = 22143;
export const experiments = [driveTree];

export function newSpecimen(spec = driveTree, target = spec.start, seed = STANDALONE_SEED, options = {}) {
  const state = {
    options,
    p: new MagicPool(Math.ceil(spec.max / 2)), // the reverse tree owns a matching pool
    a: options.drive?.curvature ?? spec.knobs[0][4], // max curvature
    b: options.drive?.curvatureRate ?? spec.knobs[1][4], // max curvature rate
    dt: 1 / SIMULATION.framesPerSecond,
    t: 0,
    frame: 0,
    target,
    pointer: { x: VIEW_WIDTH / 2, y: VIEW_HEIGHT / 2, down: false },
    rand: seededRandom(seed),
    metric: '',
  };
  spec.init(state);
  return state;
}

export function drawSpecimen(context, spec, state, now) {
  // A preview can use a wall clock. During a drive the solver alone moves
  // the vehicle, so repainting cannot affect the route or the trail.
  if (!state.trip && now !== undefined) {
    if (!state.best || state.clockStart !== state.pathStart || state.clockVersion !== state.version) {
      state.clockStart = state.pathStart;
      state.clockVersion = state.version;
      state.clockAt = now;
    }
    state.playbackTime = (now - state.clockAt) * 0.001;
  }
  spec.draw(context, state);
}

// The CPU index remains available while WebGPU is starting, busy or unavailable.
function selectPlanner(state) {
  if (state.options?.drive?.compute === 'cpu') {
    state.gpu?.destroy();
    state.gpu = null;
  } else if (!state.gpu) {
    state.gpu = driveGpu.create();
  }
}

function beginFrame(state, settings) {
  state.target = settings.populationTarget ?? state.target;
  state.a = settings.a ?? state.a;
  state.b = settings.b ?? state.b;
  state.dt = settings.dt ?? state.dt;
  state.t += state.dt;
  state.frame++;
  state.pointer = settings.pointer ?? { down: false };
  state.options = settings.options ?? state.options;
  selectPlanner(state);
}

export class SpecimenEngine {
  constructor(canvas, spec = driveTree) {
    this.canvas = canvas;
    this.spec = spec;
    this.plotsOpen = false;
    this.camera = new FollowCamera(canvas);
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.watched = 0;
  }

  get focus() {
    return this.plotsOpen;
  }

  set focus(open) {
    // Reopening Plots restores the fit. A resize or rotation keeps a pinch.
    if (open && !this.plotsOpen) this.camera.resetZoom();
    this.plotsOpen = open;
  }

  async initialize(capacity, settings = {}) {
    this.state?.gpu?.destroy();
    this.destroyed = false;
    const target = settings.populationTarget ?? capacity;
    this.state = newSpecimen(this.spec, target, settings.seed, settings.options);
    selectPlanner(this.state);

    const forward = this.state.p;
    const reverse = this.state.reverse.p;
    this.created = forward.created + reverse.created;
    this.removed = forward.removed + reverse.removed;
    this.reused = forward.reused + reverse.reused;
    this.watched = this.state.root.id;
    this.stats = { active: forward.n + reverse.n };
    this.time = 0;
  }

  async step(settings, shapes, { render = true } = {}) {
    const start = performance.now();
    const state = this.state;
    const priorPool = state.p;
    beginFrame(state, settings);
    this.spec.step(state, settings.trigger);

    const forward = state.p;
    const reverse = state.reverse.p;
    // A swap moves each tree's ID namespace along with its pool.
    if (forward !== priorPool) this.watched = state.root.id;
    const computeMs = performance.now() - start;
    if (render) this.draw();

    const active = forward.n + reverse.n;
    this.stats = {
      active,
      drawn: render ? active : 0,
      insertedTotal: forward.created + reverse.created - this.created,
      erasedTotal: forward.removed + reverse.removed - this.removed,
      reused: forward.reused + reverse.reused - this.reused,
      bytes: forward.bytes + reverse.bytes + state.reverse.index.bytes + state.index.bytes
        + state.wallIndex.bytes + (state.gpu?.bytes || 0),
      computeMs,
      completionMs: performance.now() - start,
    };
    return this.stats;
  }

  follow(next = false) {
    const pool = this.state.p;
    if (!pool.n) return 'No live entries';
    if (next || pool.find(this.watched) < 0) {
      const slot = Math.max(0, pool.find(this.watched));
      this.watched = pool.ids[(slot + Math.ceil(pool.n * 0.381)) % pool.n];
    }
    const id = this.watched;
    return 'ID ' + id + '  /  gen ' + pool.gen[id] + '  /  slot ' + pool.find(id);
  }

  draw() {
    const { canvas, ctx, state } = this;
    const camera = this.focus && state.trip ? this.camera.frame(state, this.landscape) : null;
    state.view = new MapView(canvas, camera);
    state.view.applyTo(ctx);
    drawSpecimen(ctx, this.spec, state, performance.now());
  }

  async redraw() {
    this.draw();
  }

  async destroy() {
    this.state?.gpu?.destroy();
    this.destroyed = true;
  }
}
