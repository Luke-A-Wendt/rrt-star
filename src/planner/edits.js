// Apply all frame inputs before moving the vehicle. Map and limit changes
// take precedence over incremental pose repair or a cost-only update.

import { driveMaps } from '../driveMaps.js';
import { driveRepair } from '../driveRepair.js';
import { newTrip } from '../driveTrip.js';
import { INTERACTION } from '../settings.js';
import { reachable } from '../wallGrid.js';
import { intersectsCut, samePose, toTreePose } from './geometry.js';
import { applyPointer } from './gestures.js';
import { syncReverseTree, resetTrip, resetPair, swapForests } from './pair.js';
import { considerRoute, applyCosts } from './routes.js';
import { moveTreeEndpoints, repriceTree } from './treeLifecycle.js';
import { applyWalls } from './wallChanges.js';
import { clearanceFor, loadMap } from './world.js';

function repairMovedEndpoints(state, reprice) {
  const previous = state.best && {
    edges: state.best.edges,
    start: state.root,
    goal: state.goal
  };
  const oldRoot = state.root;
  const oldOther = state.reverse.root;
  state.joinAfter = state.t + INTERACTION.dragRepairDelay;
  moveTreeEndpoints(state, reprice, state.reverse);
  syncReverseTree(state);
  moveTreeEndpoints(state.reverse, reprice, state);
  state.reverse.joinAfter = state.joinAfter;
  const left = oldRoot !== state.root;
  const right = oldOther !== state.reverse.root;
  if (left || right) {
    state.focus = {
      root: left,
      t: state.t
    };
    state.reverse.focus = {
      root: right,
      t: state.t
    };
    if (state.drag && !state.drag.cut) {
      state.drag.moved = true;
      state.drag.prior ??= previous;
    }
    driveRepair.splice(state, state.drag?.prior ?? previous, intersectsCut, considerRoute);
  }
}

export function applyEdits(state, reset) {
  const options = state.options?.drive || {};
  const pointer = state.pointer;
  const changedMap = options.map && options.map !== state.map && Object.hasOwn(driveMaps, options.map);
  if (changedMap) loadMap(state, options.map, options);
  const anchor = { ...state.poses[0] };
  const goal = { ...state.poses[1] };
  const inFlight = state.trip?.distance > 0;
  // Changing clearance moves every collision face, even when the physical
  // walls are unchanged. Rebuild the index before testing either endpoint.
  const clearanceChanged = state.clearance !== clearanceFor(options);
  const limitsChanged = changedMap || clearanceChanged || state.a !== state.K || state.b !== state.U;
  if (!changedMap && (clearanceChanged || state.wallEdit !== options.wallEdit)) {
    applyWalls(state, options, limitsChanged || reset);
  }
  let changed = false;
  state.K = state.a;
  state.U = state.b;
  if (options.edit !== undefined && state.edit !== options.edit && options.poses) {
    state.poses = options.poses.map(node => ({
      ...node
    }));
    state.edit = options.edit;
    changed = true;
  }
  const reprice = applyCosts(state, options);
  if (options.selected !== undefined) state.selected = options.selected;
  state.tree = options.tree !== false;
  if (applyPointer(state, pointer)) changed = true;
  state.placementBlocked = false;
  if (changed && options.keepConnected && !changedMap) {
    const driver = !reset && samePose(anchor, state.poses[0]) ? state.trip?.pose : null;
    if (!reachable(driveMaps[state.map], state.lattice, state, state.poses, driver)) {
      state.poses = [anchor, goal];
      changed = false;
      state.placementBlocked = true;
    }
  }
  if (!reset && changed && state.trip) {
    if (!samePose(anchor, state.poses[0])) {
      state.trip = newTrip(toTreePose(state.poses[0]));
    } else {
      state.trip.arrived = false;
    }
  }
  // Commit both new poses before resetting, so no branch from the
  // previous start or goal can be spliced into the new run.
  if (reset) {
    resetTrip(state);
  } else if (limitsChanged) {
    resetPair(state);
  } else if (changed && !inFlight && !options.rolling && state.poses.every((p, i) => samePose(p, state.reverse.poses[i]))) {
    swapForests(state, reprice);
  } else if (changed) {
    repairMovedEndpoints(state, reprice);
  } else if (reprice) {
    applyCosts(state.reverse, state);
    repriceTree(state);
    repriceTree(state.reverse);
  }
  return changed || limitsChanged || reset;
}
