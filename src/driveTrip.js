// Split the first remaining edge at the actual driver pose. Only checked travel enters the trail.

import { VIEW_HEIGHT } from './settings.js';
import { steering } from './steering.js';

const { abs, cos, sin, hypot } = Math;
const DISTANCE_EPSILON = 1e-9;
const KNOT_TOLERANCE = 0.00015;
const HEADING_TOLERANCE = 1e-7;

export function newTrip(pose) {
  return {
    pose,
    trail: [{
      x: pose.x,
      y: pose.y
    }],
    distance: 0,
    rate: 0,
    shiftElapsed: 0,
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
  // At an edge join report the incoming derivative until the next piece
  // is actually driven. This also keeps the reading stable through a cut.
  trip.rate = steering.rate(edge, 1);
  trip.pose = pose;
}

// A speed cap applies throughout each equal arc-length interval. Interpolate
// inside the last interval, never by the average speed of the entire edge.
function partialDistance(length, intervals, seconds) {
  for (let i = 0; i < intervals.length; i++) {
    if (seconds < intervals[i]) return length * (i + seconds / intervals[i]) / intervals.length;
    seconds -= intervals[i];
  }
  return length;
}

// Spend one frame of simulation time on the checked prefix. Each actual
// gear change costs the same fixed time, including those inside a frame.
// Credit survives replanning at the same pose, never movement in either gear.
export function consumeTime(state, seconds) {
  const { trip, best } = state;
  let gear = trip.pose.gear;
  let distance = 0;
  for (const edge of best.edges) {
    if (seconds <= 0) break;
    if (gear && gear !== edge.sig) {
      const shift = state.shift ?? steering.defaults.shift;
      const remaining = Math.max(0, shift - trip.shiftElapsed);
      const wait = Math.min(remaining, seconds);
      trip.shiftElapsed += wait;
      seconds -= wait;
      if (seconds <= 0) break;
    }

    const timing = steering.edgeTiming(state, edge);
    if (seconds < timing.time) {
      const partial = partialDistance(edge.length, timing.seconds, seconds);
      if (partial > DISTANCE_EPSILON) {
        distance += partial;
        trip.shiftElapsed = 0;
      }
      break;
    }
    trip.shiftElapsed = 0;
    distance += edge.length;
    seconds -= timing.time;
    gear = edge.sig;
  }
  const result = consumeRoute(state, distance);
  // A failed split may have stopped us before the predicted gear change.
  if (!result.tail) trip.shiftElapsed = 0;
  return result;
}

// Only consume a collision-checked incumbent. A new choice starts at zero
// arc length at the car's current pose, never at a clock offset into it.
export function consumeRoute(state, distance) {
  const { trip, best } = state;
  const steps = [];
  let i = 0;
  let rest = null;
  for (; distance > DISTANCE_EPSILON && i < best.edges.length; i++) {
    const from = trip.pose;
    const edge = best.edges[i];
    const fraction = distance + DISTANCE_EPSILON >= edge.length ? 1 : distance / edge.length;
    // Reparameterize the same signed polynomial on either side of the
    // moving pose. A failed check leaves the car at the last valid point.
    const piece = steering.portion(state, from, edge, 0, fraction);
    if (!piece) break;
    let { x, y, endH: h, endK: k } = piece;
    if (fraction === 1) {
      // A steering connection is solved to a small numerical tolerance.
      // Attach to its exact knot or the requested terminal pose.
      const last = i + 1 === best.edges.length;
      const knot = last ? state.goal : edge;
      if (hypot(x - knot.x, y - knot.y) > KNOT_TOLERANCE || last && abs(steering.wrap(h - knot.h)) > HEADING_TOLERANCE) break;
      x = knot.x;
      y = knot.y;
      if (last) h = state.goal.h;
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
    distance = rest ? 0 : distance - piece.length;
  }
  const edges = best.edges.slice(i);
  if (rest) edges.unshift(rest);
  // In a grazing contact, the tighter subdivision of the new first
  // edge can fail even after the original chord checks passed. Don't
  // keep retrying that same path indefinitely from a stationary pose.
  if (distance > DISTANCE_EPSILON && i < best.edges.length) {
    trip.rejected.add(edges[0].path);
    return {
      steps,
      tail: null
    };
  }
  trip.arrived = !edges.length;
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
