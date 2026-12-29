import {INTERACTION} from "../settings.js";
import {disc, line, stroke, TAU} from './canvas.js';

const CUT_COLOR = '#efefef';
const CUT_SECONDS = INTERACTION.cutLifetime;
const SPARK_SECONDS = .48;
const MAX_SPARKS = 112;

function drawCut(ctx, {x, y, X, Y}, remaining) {
  ctx.globalAlpha = remaining * remaining;
  if (x === X && y === Y) {
    // A tap leaves an expanding ring instead of a swipe.
    disc(ctx, x, y, 11 + 21 * (1 - remaining), CUT_COLOR, 4);
    disc(ctx, x, y, 6, '#fff');
    return;
  }
  ctx.beginPath();
  line(ctx, x, y, X, Y);
  stroke(ctx, '#ffffff38', 29 * remaining);
  stroke(ctx, '#151515d9', 14 * remaining);
  stroke(ctx, CUT_COLOR, 6 * remaining);
}

function drawSpark(ctx, {x, y}, age) {
  ctx.globalAlpha = (1 - age) * (1 - age);
  const spin = x * 1.7 + y * .4;
  ctx.beginPath();
  for (let ray = 0; ray < 3; ray++) {
    const angle = spin + ray * TAU / 3;
    const start = 4 + age * (23 + ray * 8);
    const end = start + 9 * (1 - age);
    const dx = Math.cos(angle), dy = Math.sin(angle);
    line(ctx, x + start * dx, y + start * dy, x + end * dx, y + end * dy);
  }
  stroke(ctx, '#dadada', 4);
  disc(ctx, x, y, 4.5 * (1 - age), '#fff');
}

export function drawCuts(ctx, state, zoom = 1) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.scale(1 / zoom, 1 / zoom);
  for (const cut of state.cuts || []) {
    const remaining = 1 - (state.t - cut.t) / CUT_SECONDS;
    if (remaining <= 0) continue;
    const {x, y, X, Y} = cut;
    drawCut(ctx, {x: x * zoom, y: y * zoom, X: X * zoom, Y: Y * zoom}, remaining);
  }
  // A swipe near the root can cut hundreds of edges at once. Only draw
  // the newest sparks, keeping the cost bounded during an active gesture.
  const sparks = state.sparks || [];
  for (let i = Math.max(0, sparks.length - MAX_SPARKS); i < sparks.length; i++) {
    const age = (state.t - sparks[i].t) / SPARK_SECONDS;
    if (age >= 1) continue;
    drawSpark(ctx, {x: sparks[i].x * zoom, y: sparks[i].y * zoom}, age);
  }
  ctx.restore();
}
