// Canvas composition, back to front. Each overlay owns its own geometry
// and styling. The planner also queries handle positions for hit testing.
import {VIEW_WIDTH, VIEW_HEIGHT} from './settings.js';
import {hasBody} from './vehicles.js';
import {background} from './render/canvas.js';
import {drawTrees} from './render/density.js';
import {plates} from './render/board.js';
import {displayPose, drawDriver, drawGoal, handle, waypointGeometry} from './render/endpoints.js';
import {drawPoseRing, goalHandle, poseRing} from './render/goalHandle.js';
import {drawCuts} from './render/cuts.js';
import {drawDrivenPath, drawOptimalPath, marker} from './render/motion.js';

export {blueInk, orangeInk, white, black} from './render/canvas.js';
export {mapThumbnail, shell, plates} from './render/board.js';
export {pointOnRoute} from './render/motion.js';

export function rrtArt(ctx, state) {
  ctx.save();
  const {view} = state;
  const zoom = view?.zoom ?? 1;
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
  const driver = point && (state.trip || !state.invalid) ? displayPose(state, point) : null;
  if (state.options?.drive?.showDrivenPath) drawDrivenPath(ctx, state);
  if (state.options?.drive?.showOptimalPath) drawOptimalPath(ctx, state, point);
  plates(ctx, state);
  if (state.cuts?.length || state.sparks?.length) drawCuts(ctx, state, zoom);
  if (state.reverse?.sparks?.length) drawCuts(ctx, {sparks: state.reverse.sparks, t: state.t}, zoom);

  // Paint both vehicles inside the map, then release the map clip so
  // the rings stay visible near the frame in the follow view.
  const goal = waypointGeometry(state, state.goalIndex ?? 1);
  if (!state.trip?.arrived) drawGoal(ctx, state, goal);
  if (driver) drawDriver(ctx, state, driver);
  ctx.restore();

  // Keep the editable goal on top as the markers meet. At arrival the
  // parked vehicle shares the goal pose and needs at most one ring.
  const control = goalHandle(state, goal);
  const pointMode = !hasBody(state);
  // Keep the Point visible even during the brief wait for a new maze.
  if (driver && (!state.trip?.arrived || (pointMode && !control))) {
    const ego = poseRing(state, driver);
    if (ego) drawPoseRing(ctx, ego, state.drag?.index === 0 ? state.drag : null);
  }
  if (control) drawPoseRing(ctx, control, state.drag?.index === 0 ? null : state.drag);
}
rrtArt.handle = handle;
rrtArt.marker = marker;
