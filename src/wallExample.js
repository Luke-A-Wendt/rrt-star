// Centre the 3 m drive so the frame never limits the 0.5–9 m wall example.
// The same trace and timing routines as the planner decide what is possible.
import { steering } from './steering.js';
import { paddedWall } from './angledClearance.js';
import { COSTS, LIMITS, WALL_THICKNESS } from './settings.js';

export function wallExample(gap) {
  const start = { x: 10.5, y: 14, h: 0, k: 0 };
  const end = { ...start, x: start.x + 3 };
  const wall = [8, start.y - gap - WALL_THICKNESS, 8, WALL_THICKNESS];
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
