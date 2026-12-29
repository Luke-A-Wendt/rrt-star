// Canvas composition, back to front. Each overlay owns its own geometry
// and styling. The planner also queries handle positions for hit testing.
import {VIEW_WIDTH, VIEW_HEIGHT} from './settings.js';
import {background} from './render/canvas.js';
import {drawTrees} from './render/density.js';
import {plates} from './render/board.js';
import {endpoint, handle} from './render/endpoints.js';
import {drawCuts} from './render/cuts.js';
import {drawDriver, drawTrail, marker} from './render/motion.js';

export {blueInk, orangeInk, white, black} from './render/canvas.js';
export {mapThumbnail, shell, plates} from './render/board.js';
export {endpoint} from './render/endpoints.js';
export {pointOnRoute} from './render/motion.js';

export function rrtArt(ctx, state) {
  ctx.save();
  const {view} = state;
  const zoom = view?.zoom ?? 1;
  const weight = view?.focus ? 1 / zoom : Math.min(1, 10 / (state.scale ?? 1));
  if (view?.focus) {
    // A camera near the border can see outside the physical map.
    const {left, top, right, bottom} = view.bounds;
    ctx.fillStyle = background;
    ctx.fillRect(left - 1, top - 1, right - left + 2, bottom - top + 2);
    ctx.beginPath();
    ctx.rect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
    ctx.clip();
  } else if (state.tree === false) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
  }
  if (state.tree !== false) drawTrees(ctx, state);

  const point = marker(state);
  const showDriver = point && (state.trip || !state.invalid);
  if (showDriver) drawTrail(ctx, state, point, weight);
  plates(ctx, state);
  if (state.cuts?.length || state.sparks?.length) drawCuts(ctx, state, zoom);
  if (state.reverse?.sparks?.length) drawCuts(ctx, {sparks: state.reverse.sparks, t: state.t}, zoom);

  // The driver passes behind the numbered caps and their heading arrows.
  const active = state.selected === 0 ? 0 : 1;
  if (showDriver) drawDriver(ctx, point, zoom);
  endpoint(ctx, state, 1 - active);
  endpoint(ctx, state, active);
  ctx.restore();
}
rrtArt.handle = handle;
rrtArt.marker = marker;
