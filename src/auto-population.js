// Keep the frame rate steady by changing the target number of nodes.
// This controller never changes the simulation time step or steering limits.
const WINDOW_MS = 950;
const MIN_SAMPLES = 4;
const WORK_PERCENTILE = 0.90;
const REDUCE_BELOW = 0.93; // fractions of the target frame rate
const GROW_ABOVE = 0.96;
const WORK_HEADROOM = 0.94; // fraction of the per-frame time budget
const MIN_GROWTH = 128;

function growthFactor(work, budget) {
  if (work < budget * 0.30) return 1.60;
  if (work < budget * 0.50) return 1.30;
  if (work < budget * 0.75) return 1.14;
  if (work < budget * 0.88) return 1.05;
  return 1.015;
}

function reductionFactor(fps, target, work, budget) {
  const timeRatio = budget * WORK_HEADROOM / Math.max(0.01, work);
  const factor = Math.min(fps / target, timeRatio) * 0.98;
  return Math.max(0.50, Math.min(0.95, factor));
}

export class AutoPopulation {
  constructor() {
    this.reset();
  }

  reset() {
    this.samples = [];
    this.elapsed = 0;
    this.status = 'Warming up';
    this.lastDecision = null;
  }

  observe({ intervalMs, workMs, count, min, max, target }) {
    if (![intervalMs, workMs, count, min, max, target].every(Number.isFinite)) return null;
    if (intervalMs <= 0 || workMs < 0 || target <= 0) return null;
    const lower = Math.max(1, Math.floor(min));
    const upper = Math.max(lower, Math.floor(max));
    count = Math.min(upper, Math.max(lower, Math.floor(count)));

    this.samples.push({ intervalMs, workMs });
    this.elapsed += intervalMs;
    if (this.samples.length < MIN_SAMPLES || this.elapsed < WINDOW_MS) return null;

    const fps = 1000 * this.samples.length / this.elapsed;
    const costs = this.samples.map(sample => sample.workMs).sort((a, b) => a - b);
    const work = costs[Math.floor((costs.length - 1) * WORK_PERCENTILE)];
    const budget = 1000 / target;
    this.samples = [];
    this.elapsed = 0;

    let next = count;
    if (fps < target * REDUCE_BELOW || work > budget) {
      const factor = reductionFactor(fps, target, work, budget);
      next = Math.max(lower, Math.floor(count * factor));
      this.status = next < count ? 'Reducing load' : `At minimum · ${target} FPS not reached`;
    } else if (fps >= target * GROW_ABOVE && work < budget * WORK_HEADROOM) {
      const growth = growthFactor(work, budget);
      next = Math.min(upper, Math.max(count + MIN_GROWTH, Math.ceil(count * growth)));
      this.status = next > count ? 'Growing trees' : 'At maximum · target met';
    } else {
      this.status = fps >= target * REDUCE_BELOW ? 'FPS budget reached · holding target' : 'Settling';
    }
    this.lastDecision = {
      count: next, previous: count, fps, p90WorkMs: work, status: this.status, samples: costs.length,
    };
    return this.lastDecision;
  }
}

// Advance the deadline from its previous value to accommodate displays
// whose refresh rate is not a multiple of the target. Skip missed frames.
export class FramePacer {
  constructor() {
    this.reset();
  }

  reset() {
    this.next = 0;
  }

  ready(now, fps) {
    const period = 1000 / fps;
    if (now + 0.5 < this.next) return false;
    if (this.next === 0) this.next = now;
    this.next += period;
    if (this.next < now - period) this.next = now + period;
    return true;
  }
}
