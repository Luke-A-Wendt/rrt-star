// Apply all frame inputs before moving the vehicle. Map and limit changes
// take precedence over incremental pose repair or a cost-only update.

import { driveMaps } from '../driveMaps.js';
import { driveRepair } from '../driveRepair.js';
import { INTERACTION } from '../settings.js';
import { withinCurvature, withinSteeringLimits } from '../steering.js';
import { hasBody, vehicleKind } from '../vehicles.js';
import { poseFree } from '../steering/vehicleSweep.js';
import { reachable } from '../wallGrid.js';
import { intersectsCut, samePose, startPose, toTreePose } from './geometry.js';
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
  if (!state.trip?.arrived) return;
  // Playback already checked the terminal curve. Keep its actual rate in
  // drivenSteps for the plots, but release the steering input at every stop
  // so a newly selected trailer cannot inherit a parked car's turn rate.
  state.trip.rate = 0;
  if (!hasNextGoal(state) || state.pointer.down || state.invalid) return;
  const next = state.goalIndex + 1;
  if (state.coverage && !state.editedGoals.has(next)) {
    state.waypoints[next] = chooseNextGoal(state, next);
  }
  targetPose(state, next);
  state.trip.legReverse = 0;
  state.trip.arrived = false;
  repairMovedEndpoints(state, false);
}

// Never reuse a branch proved feasible with a different hull. A switch
// preserves the current pose, gear and course when the new body fits.
function selectVehicle(state, kind) {
  if (kind === state.vehicle) return false;
  const model = { ...state, vehicle: kind };
  const remaining = (state.waypoints ?? state.poses).slice(state.goalIndex);
  if (hasBody(model) && (!poseFree(model, startPose(state)) ||
      remaining.some(pose => !poseFree(model, toTreePose(pose))))) return false;
  state.vehicle = kind;
  // A previously failed turn in this cell may fit the new vehicle.
  state.guide = state.reverse.guide = null;
  return true;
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
  if (!restart && (options.keepConnected || hasBody(state))) {
    const driver = movedStart ? null : state.trip?.pose;
    const markers = state.waypoints ?? state.poses;
    const blocked = hasBody(state) && markers.some((pose, i) =>
      (i === 0 ? movedStart : !samePose(pose, previous[i])) && !poseFree(state, toTreePose(pose)));
    if (blocked || options.keepConnected && !reachable(state.board, state.lattice, state, markers, driver)) {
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
  // A fresh automatic course may be paired with a new hull. Install its
  // walls and poses together before checking room for that vehicle.
  const newRound = reset && options.wallEdit !== state.wallEdit;
  if (changedMap || newRound) loadMap(state, options.map, options);
  const vehicleChanged = selectVehicle(state, vehicleKind(options.vehicle));
  const inFlight = state.trip?.distance > 0;
  // Changing clearance moves every collision face, even when the physical
  // walls are unchanged. Rebuild the index before testing either endpoint.
  const clearanceChanged = state.clearance !== clearanceFor(options);
  const tightening = state.a < state.K && !vehicleChanged && !changedMap && !clearanceChanged && state.wallEdit === options.wallEdit;
  const limitsChanged = vehicleChanged || changedMap || clearanceChanged || state.a !== state.K || state.b !== state.U;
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
    // A steering edit must not reopen a passage excluded by a live cut.
    const remaining = state.best?.edges;
    resetPair(state, !changedMap);
    if (tightening && !changed && state.trip && !state.invalid && withinCurvature(state.root.k, state.a)) {
      // Keep driving a checked suffix if possible. Otherwise try a new
      // path under the selected limits before spending this frame.
      if (remaining?.every(edge => withinSteeringLimits(state, edge) && !intersectsCut(state, edge))) {
        considerRoute(state, remaining);
      }
      seedFromGrid(state);
      return false;
    }
  } else if (changed && !hasBody(state) && !inFlight && !options.rolling && state.poses.every((p, i) => samePose(p, state.reverse.poses[i]))) {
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
