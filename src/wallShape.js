// Physical coordinates are metres. The first four entries are always the
// bounds used by the spatial index. Angled plates and filled polygons also
// carry their true geometry so all consumers see the same surface.
import { WALL_THICKNESS } from './settings.js';

export function wallPolygon([x, y, w, h, shape]) {
  if (shape?.polygon) return shape.polygon;
  if (!shape?.line) return [x, y, x + w, y, x + w, y + h, x, y + h];
  return plateCorners(shape.line);
}

export function plateCorners([x, y, X, Y], thickness = WALL_THICKNESS) {
  const half = thickness / 2;
  const ratio = half / Math.hypot(X - x, Y - y);
  const dx = (X - x) * ratio, dy = (Y - y) * ratio;
  // Extend each cap half a wall width along the tangent. Offsetting to
  // either side along the normal yields the four corners in CCW order.
  return [
    x - dx + dy, y - dy - dx, X + dx + dy, Y + dy - dx,
    X + dx - dy, Y + dy + dx, x - dx - dy, y - dy + dx,
  ];
}

export function angledWall(line) {
  const [x, y, X, Y] = line;
  const dx = Math.abs(X - x), dy = Math.abs(Y - y);
  const pad = WALL_THICKNESS / 2 * (dx + dy) / Math.hypot(dx, dy);
  return [Math.min(x, X) - pad, Math.min(y, Y) - pad, dx + 2 * pad, dy + 2 * pad, { line }];
}
