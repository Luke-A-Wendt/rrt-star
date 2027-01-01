// The map and three plots share a pen. The caller sets the scale and
// saves/restores the canvas state.
import { blueInk, stroke } from './canvas.js';

export const PLOT_INK = { rim: '#3f9fea', core: blueInk };
const MAP_INK = { ...PLOT_INK, outline: '#060606e6' };
export const PLANNED_INK = { ...MAP_INK, weight: 1.25 };
export const DRIVEN_INK = { ...MAP_INK, weight: 1 };

const OUTLINE = 16;
const RIM = 10;
const WIDTH = 8;
const DASH = 15;
const GAP = 19;

// One stroke per continuous gear run keeps dashes intact across samples,
// frames, edge joins and replanning boundaries.
export class TrailStroke {
  constructor(ctx, weight, x, y, ink = PLOT_INK, offset = 0) {
    this.ctx = ctx;
    this.weight = weight;
    this.ink = ink;
    this.offset = offset;
    this.x = x;
    this.y = y;
    this.gear = 0;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
  }

  add(x, y, gear) {
    if (x === this.x && y === this.y) return;
    if (gear !== this.gear) {
      this.flush();
      this.gear = gear;
      this.ctx.beginPath();
      this.ctx.moveTo(this.x, this.y);
    }
    this.ctx.lineTo(x, y);
    this.x = x;
    this.y = y;
  }

  flush() {
    const { ctx, gear, weight, ink } = this;
    if (!gear) return;
    // Mask the earlier stroke where a reverse run retraces it.
    if (ink.outline) stroke(ctx, ink.outline, OUTLINE * weight);
    if (gear < 0) {
      ctx.setLineDash([DASH * weight, GAP * weight]);
      ctx.lineDashOffset = this.offset % ((DASH + GAP) * weight);
    }
    stroke(ctx, ink.rim, RIM * weight);
    stroke(ctx, ink.core, WIDTH * weight);
    if (gear < 0) {
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
    }
    this.offset = 0;
  }
}
