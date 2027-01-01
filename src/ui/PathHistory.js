// Distance is unsigned travel in metres, including reverse. Steering values
// retain the solver's signed-distance convention in either gear.
import { hasBody } from '../vehicles.js';
import { wallGapSquared } from '../angledClearance.js';
import { driveMaps } from '../driveMaps.js';
import { VIEW_HEIGHT, WALL_INSET } from '../settings.js';
import { vehicleClearance } from '../steering/vehicleSweep.js';
import { steering } from '../steering.js';

const MAX_SAMPLES = 65536;
const CACHE_RADIUS = 8; // metres of movement before checking all walls again
const RATE_ROUNDOFF = 1e-10; // ignore numerical noise when an edge is split

// Distances use the physical faces, including Euclidean distance to corners.
export function collisionDistance(board, walls, pose) {
  const { x, y } = pose;
  const frameGap = Math.min(x, y, board.width - x, board.height - y) - WALL_INSET;
  if (frameGap <= 0) return 0;
  let best = frameGap * frameGap;
  for (const wall of walls) best = Math.min(best, wallGapSquared(wall, pose));
  return Math.sqrt(best);
}

// After a displacement of at most R the closest surface can be at most R
// farther away. A wall initially more than 2R beyond it cannot catch up.
// This keeps long runs on the largest maps exact without scanning thousands
// of walls at every steering sample.
class Clearance {
  constructor(board, walls) {
    this.board = board;
    this.walls = walls;
  }

  at(pose) {
    if (!this.anchor || Math.hypot(pose.x - this.anchor.x, pose.y - this.anchor.y) > CACHE_RADIUS) {
      this.anchor = { x: pose.x, y: pose.y };
      const gap = collisionDistance(this.board, this.walls, pose);
      const radius = gap + 2 * CACHE_RADIUS;
      this.nearby = this.walls.filter(wall => wallGapSquared(wall, pose) <= radius * radius);
      return gap;
    }
    return collisionDistance(this.board, this.nearby, pose);
  }
}

export class PathHistory {
  constructor() {
    this.trip = null;
    this.distance = 0;
    this.samples = [];
  }

  startsNewTrip({ trip, map, vehicle }) {
    return vehicle !== this.vehicle || trip !== this.trip || map !== this.map || trip.distance < this.distance;
  }

  update(state) {
    const { trip, fixedWalls, map, a, b, drivenSteps } = state;
    const reset = this.startsNewTrip(state);
    const wallsChanged = state.vehicle !== this.vehicle || map !== this.map || fixedWalls !== this.clearance?.walls;
    const limitsChanged = a !== this.a || b !== this.b || this.minimumGap !== state.clearance;
    this.minimumGap = state.clearance;
    this.a = a;
    this.b = b;
    if (!reset && !wallsChanged && trip.distance === this.distance) return limitsChanged;

    if (wallsChanged) {
      this.vehicle = state.vehicle;
      this.clearance = hasBody(state)
        ? { walls: fixedWalls, at: p => vehicleClearance(state, p.x, p.y, p.h, p.k) }
        : new Clearance(state.board ?? driveMaps[map], fixedWalls);
    }
    if (reset) {
      this.trip = trip;
      this.map = map;
      this.samples.length = 0;
      this.distance = 0;
    }

    if (trip.distance > this.distance && drivenSteps?.length) {
      // A display attached mid-drive can only recover this update's pieces.
      if (!this.samples.length) {
        const length = drivenSteps.reduce((sum, step) => sum + step.piece.length, 0);
        this.distance = Math.max(0, trip.distance - length);
      }
      for (const step of drivenSteps) this.appendStep(step, state.ppm);
    } else {
      // Initial pose or a wall edit at rest. Never advance the graph on a timer.
      if (this.samples.at(-1)?.s === trip.distance) this.samples.pop();
      this.samples.push({
        s: trip.distance, gear: trip.pose.gear ?? 0,
        k: trip.pose.k, rate: trip.rate, d: this.clearance.at(trip.pose),
      });
    }
    this.distance = trip.distance;
    // Trim in chunks so a prolonged run does not shift the array every frame.
    if (this.samples.length > MAX_SAMPLES) {
      this.samples.splice(0, this.samples.length - MAX_SAMPLES * 0.75);
    }
    return true;
  }

  appendStep({ piece, pose }, ppm) {
    // The gear belongs to the segment ending at
    // each sample. One frame can contain pieces driven in different gears.
    const { path, length, sig: gear } = piece;
    const count = path.length / 2 - 1;
    const last = this.samples.at(-1);
    const outgoing = steering.rate(piece, 0);
    if (last && last.s === 0) {
      last.rate = outgoing;
      last.gear = gear;
    } else if (last && Math.abs(last.rate - outgoing) > RATE_ROUNDOFF) {
      // Incoming and outgoing derivatives share one knot. Keeping both
      // draws a vertical change without inventing extra travel.
      this.samples.push({ ...last, gear, rate: outgoing });
    }

    for (let i = last ? 1 : 0; i <= count; i++) {
      const t = i / count;
      const point = i === count && pose ? pose : {
        x: path[2 * i] / ppm,
        y: (VIEW_HEIGHT - path[2 * i + 1]) / ppm,
        h: steering.heading(piece, t),
        k: steering.curvature(piece, t),
      };
      this.samples.push({
        s: this.distance + length * t, gear,
        k: steering.curvature(piece, t),
        rate: steering.rate(piece, t),
        d: this.clearance.at(point),
      });
    }
    this.distance += length;
  }
}
