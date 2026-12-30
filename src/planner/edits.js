// Apply all frame inputs before moving the vehicle. Map and limit changes
// take precedence over incremental pose repair or a cost-only update.

import { driveMaps } from '../driveMaps.js';
import { driveRepair } from '../driveRepair.js';
import { INTERACTION } from '../settings.js';
import { reachable } from '../wallGrid.js';
import { intersectsCut, samePose } from './geometry.js';
import { chooseNextGoal } from './goalSelection.js';
import { applyPointer } from './gestures.js';
import { syncReverseTree, resetTrip, resetPair, swapForests } from './pair.js';
import { considerRoute, applyCosts } from './routes.js';
import { seedFromGrid } from './seeding.js';
import { moveTreeEndpoints, repriceTree } from './treeLifecycle.js';
import { applyWalls } from './wallChanges.js';
import { hasNextGoal, installPoses, startTrip, targetPose } from './waypoints.js';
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

// Only the target changes at an intermediate arrival. Keep the physical
// root, executed trail, clock and any active cuts across this transition.
export function advanceGoal(state) {
  if (!state.trip?.arrived || !hasNextGoal(state) || state.pointer.down || state.invalid) return;
  const next = state.goalIndex + 1;
  if (state.coverage && !state.editedGoals.has(next)) {
    state.waypoints[next] = chooseNextGoal(state, next);
  }
  targetPose(state, next);
  state.trip.arrived = false;
  repairMovedEndpoints(state, false);
}

function editMarkers(state, options, restart) {
  if (restart) {
    state.drag = null;
    state.selected = 1;
    state.editedGoals.clear();
  }
  if (options.selected !== undefined) state.selected = options.selected;
  state.placementBlocked = false;
  const pending = options.edit !== undefined && state.edit !== options.edit && options.poses;
  if (!pending && !state.pointer.down) {
    applyPointer(state, state.pointer); // settle a released drag
    return false;
  }

  // A rejected drag must restore every marker, including future goals.
  const goalIndex = state.goalIndex;
  const previous = (state.waypoints ?? state.poses).map(pose => ({ ...pose }));
  if (pending) {
    installPoses(state, options.poses, restart ? 1 : goalIndex);
    state.edit = options.edit;
  }
  const dragged = applyPointer(state, state.pointer);
  if (!dragged && !pending) return false;

  // Dragging the arrow all the way back to its old departure is still a reset.
  const movedStart = (dragged && state.drag.index === 0) || !samePose(previous[0], state.poses[0]);
  if (!restart && options.keepConnected) {
    const driver = movedStart ? null : state.trip?.pose;
    const markers = state.waypoints ?? state.poses;
    if (!reachable(driveMaps[state.map], state.lattice, state, markers, driver)) {
      installPoses(state, previous, goalIndex);
      state.placementBlocked = true;
      return false;
    }
  }
  // Moving a future marker has no effect on the leg currently being solved.
  if (!movedStart && samePose(previous[goalIndex], state.poses[1])) return false;
  if (state.trip && !restart) {
    if (movedStart) {
      if (state.waypoints) targetPose(state, 1);
      state.selected = 0;
      startTrip(state);
    } else {
      // Keep a manually placed target if the driver is later restarted.
      state.editedGoals.add(goalIndex);
      state.trip.arrived = false;
    }
  }
  return true;
}

export function applyEdits(state, reset) {
  const options = state.options?.drive || {};
  const changedMap = options.map && options.map !== state.map && Object.hasOwn(driveMaps, options.map);
  if (changedMap) loadMap(state, options.map, options);
  const inFlight = state.trip?.distance > 0;
  // Changing clearance moves every collision face, even when the physical
  // walls are unchanged. Rebuild the index before testing either endpoint.
  const clearanceChanged = state.clearance !== clearanceFor(options);
  const limitsChanged = changedMap || clearanceChanged || state.a !== state.K || state.b !== state.U;
  if (!changedMap && (clearanceChanged || state.wallEdit !== options.wallEdit)) {
    applyWalls(state, options, limitsChanged || reset);
  }
  state.K = state.a;
  state.U = state.b;
  const reprice = applyCosts(state, options);
  state.tree = options.tree !== false;
  const changed = editMarkers(state, options, reset || changedMap);
  // Commit the new markers before resetting, so no branch from the
  // previous course can be spliced into the new run.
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
    // Revisit alternatives pruned under the old prices before driving
    // the first interval of a newly expensive route.
    if (state.guide) state.guide.attempt = undefined;
    seedFromGrid(state);
  }
  return changed || limitsChanged || reset;
}
