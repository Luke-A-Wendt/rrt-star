// Split the first remaining edge at the actual driver pose. Only checked travel enters the trail.

import { driverAtGoal, KNOT_TOLERANCE, validArrival } from './planner/arrival.js';
import { hasBody } from './vehicles.js';
import { VIEW_HEIGHT } from './settings.js';
import { poseFree } from './steering/vehicleSweep.js';
import { steering } from './steering.js';

const { cos, sin, hypot } = Math;
const DISTANCE_EPSILON = 1e-9;

export function newTrip(pose) {
  return {
    pose,
    trail: [{
      x: pose.x,
      y: pose.y
    }],
    distance: 0,
    signedDistance: 0,
    legReverse: 0,
    rate: 0,
    arrived: false,
    rejected: new WeakSet()
  };
}

function appendTravel(trip, edge, pose, ppm) {
  const path = edge.path;
  const trail = trip.trail;
  // Store the geometry actually driven, including bends and gear changes
  // inside a single frame. Each sample records the gear used to reach it,
  // independent of the next plan and of any later change of gear.
  for (let j = 2; j < path.length - 2; j += 2) {
    const last = trail.at(-1);
    const x = path[j] / ppm;
    const y = (VIEW_HEIGHT - path[j + 1]) / ppm;
    if (((x - last.x) ** 2 + (y - last.y) ** 2) * ppm * ppm >= 1) trail.push({
      x,
      y,
      gear: edge.sig
    });
  }
  trail.push({
    x: pose.x,
    y: pose.y,
    gear: edge.sig
  });
  trip.distance += edge.length;
  trip.signedDistance += edge.sig * edge.length;
  if (edge.sig < 0) trip.legReverse += edge.length;
  // At an edge join report the incoming derivative until the next piece
  // is actually driven. This also keeps the reading stable through a cut.
  trip.rate = steering.rate(edge, 1);
  trip.pose = pose;
}

// A speed cap applies throughout each equal arc-length interval. Interpolate
// inside the last interval, never by the average speed of the entire edge.
function elapsedFraction(intervals, seconds) {
  for (let i = 0; i < intervals.length; i++) {
    if (seconds < intervals[i]) return (i + seconds / intervals[i]) / intervals.length;
    seconds -= intervals[i];
  }
  return 1;
}

// Shift penalties affect route selection only. Spend the whole display
// frame on movement, applying each interval's speed cap in its own gear.
export function consumeTime(state, seconds, reachesGoal = true) {
  return consume(state, seconds, reachesGoal, true);
}

export function consumeRoute(state, distance, reachesGoal = true) {
  return consume(state, distance, reachesGoal, false);
}

function consume(state, budget, reachesGoal, timed) {
  const { trip, best } = state;
  const steps = [];
  let i = 0;
  let rest = null;
  for (; budget > DISTANCE_EPSILON && i < best.edges.length; i++) {
    const from = trip.pose;
    const edge = best.edges[i];
    const timing = timed ? steering.edgeTiming(state, edge) : null;
    const cost = timed ? timing.time : edge.length;
    const fraction = budget + DISTANCE_EPSILON >= cost ? 1
      : timed ? elapsedFraction(timing.seconds, budget) : budget / cost;
    // Reparameterize the same signed polynomial on either side of the
    // moving pose. A failed check leaves the car at the last valid point.
    const piece = steering.portion(state, from, edge, 0, fraction);
    if (!piece) break;
    let { x, y, endH: h, endK: k } = piece;
    if (fraction === 1) {
      // A steering connection is solved to a small numerical tolerance.
      // Attach to its exact knot or the requested terminal pose.
      const last = reachesGoal && i + 1 === best.edges.length;
      const knot = last ? state.goal : edge;
      if (last ? !validArrival(state, piece) : hypot(x - knot.x, y - knot.y) > KNOT_TOLERANCE) break;
      x = knot.x;
      y = knot.y;
      if (last) {
        // Only discard roundoff after verifying the integrated polynomial.
        h = state.goal.h;
        k = 0;
      }
    }
    const pose = {
      x,
      y,
      h,
      k,
      hx: cos(h),
      hy: sin(h),
      gear: edge.sig
    };
    if (hasBody(state) && !poseFree(state, pose)) break;
    if (fraction < 1) {
      rest = steering.portion(state, pose, edge, fraction, 1);
      if (!rest) break;
    }
    appendTravel(trip, piece, pose, state.ppm);
    steps.push({
      pose,
      piece,
      original: edge,
      rest
    });
    budget = rest ? 0 : budget - cost;
  }
  const edges = best.edges.slice(i);
  if (rest) edges.unshift(rest);
  // In a grazing contact, the tighter subdivision of the new first
  // edge can fail even after the original chord checks passed. Don't
  // keep retrying that same path indefinitely from a stationary pose.
  if (budget > DISTANCE_EPSILON && i < best.edges.length) {
    trip.rejected.add(edges[0].path);
    return {
      steps,
      tail: null
    };
  }
  trip.arrived = reachesGoal && !edges.length && driverAtGoal(state);
  const tail = {
    edges
  };
  const split = best.split - i + (rest ? 1 : 0);
  if (split >= 0) tail.split = split;
  return {
    steps,
    tail
  };
}
