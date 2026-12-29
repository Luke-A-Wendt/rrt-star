// A three-metre drive parallel to one wall, with its upper face at y = 7 − gap.
// The same trace and timing routines as the planner decide what is possible.
import { steering } from './steering.js';
import { paddedWall } from './angledClearance.js';
import { COSTS, LIMITS, WALL_THICKNESS } from './settings.js';

export function wallExample(gap) {
  const start = { x: 6, y: 7, h: 0, k: 0 };
  const end = { ...start, x: 9 };
  const wall = [4, start.y - gap - WALL_THICKNESS, 8, WALL_THICKNESS];
  const world = {
    ...COSTS, a: LIMITS.curvature, b: LIMITS.curvatureRate,
    walls: [paddedWall(wall, LIMITS.wallClearance)],
  };
  const edge = steering.connect(world, start, end, 1);
  if (!edge) return null;
  const { time } = steering.edgeTiming(world, edge);
  const speed = edge.length / time;
  return {
    speed, time,
    withShift: steering.edgeCost(world, -1, edge),
    limiter: speed < 1 / COSTS.forwardCost - 1e-9 ? 'Wall' : 'Forward speed',
  };
}
