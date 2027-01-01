// The lattice and walls are static between edits, so render them together
// and reuse the resulting board until the wall list, scale or canvas changes.
import {
  VIEW_WIDTH as W, VIEW_HEIGHT as H, DEFAULT_PPM, GRID_STEP, FOCUS_GRID_STEP, WALL_THICKNESS,
} from '../settings.js';
import {plateCorners} from '../wallShape.js';
import {black, white, wallInk, box, disc, line, stroke} from './canvas.js';

const DETAIL_SCALE = 2;
const FRAME_INSET = 27; // drawing units at the reference scale
const MIN_WALL_PIXELS = 2;
const GRID_LEVELS = [
  {multiple: 1, width: 1, color: '#d4d4d417', tick: .26},
  {multiple: 2, width: 1.5, color: '#d4d4d427', tick: .42},
  {multiple: 4, width: 2, color: '#d4d4d43a', tick: .62},
];
const PANEL_STOPS = [
  [0, '#595959'], [.09, '#8b8b8b'], [.2, '#adadad'], [.38, '#9b9b9b'],
  [.55, wallInk], [.76, '#828282'], [.93, '#707070'], [1, '#505050'],
];
const {PI, min, max} = Math;
const panels = new WeakMap();

export function shell(ctx, y, height) {
  const gradient = ctx.createLinearGradient(0, y, 0, y + height);
  for (const [offset, color] of PANEL_STOPS) gradient.addColorStop(offset, color);
  return gradient;
}

function drawMount(ctx, width, height, farEnd) {
  ctx.save();
  if (farEnd) {
    ctx.translate(width, height);
    ctx.rotate(PI);
  }
  box(ctx, 3, 3, 14, height - 6, 4, '#656565');
  box(ctx, 4, 4, 12, height - 8, 3, '#131313');
  disc(ctx, 10, height / 2, 3.5, '#ababab');
  disc(ctx, 10, height / 2, 1.7, black);
  box(ctx, 21, 1, 1, height - 2, .5, '#525252');
  ctx.restore();
}

// Draw the casing and both mounts in a frame along the wall. The
// mounting bolts stay on the grid endpoints at every slope.
function drawPlate(ctx, [x, y, w, h, shape], zoom, thickness) {
  let width = max(w, h) * zoom, height = min(w, h) * zoom;
  let angle = h > w ? PI / 2 : 0;
  if (shape?.line) {
    const [a, b, A, B] = shape.line;
    width = Math.hypot(A - a, B - b) * zoom + thickness;
    height = thickness;
    angle = Math.atan2(B - b, A - a);
  }
  ctx.save();
  ctx.translate((x + w / 2) * zoom, (y + h / 2) * zoom);
  ctx.rotate(angle);
  ctx.translate(-width / 2, -height / 2);
  box(ctx, -2, -2, width + 4, height + 5, 7, '#060606e6');
  box(ctx, 0, 0, width, height, min(9, height * .27), shell(ctx, 0, height));
  if (height >= 17 && width >= 50) {
    drawMount(ctx, width, height, false);
    drawMount(ctx, width, height, true);
  }
  ctx.restore();
}

const overview = {left: 0, top: 0, right: W, bottom: H, width: W, height: H};

// Only visit lines in the camera. Leave even multiples to the next level
// so that each line gets exactly one stroke, including along the frame.
function gridOffsets(start, end, pitch, major) {
  const offsets = [];
  for (let i = Math.ceil(start / pitch); i * pitch < end; i++) {
    if (major || i % 2) offsets.push(i * pitch);
  }
  return offsets;
}

function drawIntersections(ctx, xs, ys) {
  const r = 6;
  ctx.beginPath();
  for (const y of ys) {
    for (const x of xs) {
      line(ctx, x - r, y, x + r, y);
      line(ctx, x, y - r, x, y + r);
    }
  }
  stroke(ctx, '#d8d8d850', 2.5);
}

function drawTicks(ctx, inset, length, area, xs, ys) {
  ctx.beginPath();
  for (const x of xs) {
    line(ctx, x, inset, x, inset * (1 - length));
    line(ctx, x, area.height - inset, x, area.height - inset * (1 - length));
  }
  for (const y of ys) {
    line(ctx, inset, y, inset * (1 - length), y);
    line(ctx, area.width - inset, y, area.width - inset * (1 - length), y);
  }
  stroke(ctx, '#818181a3', 1.6);
}

function drawFrame(ctx, inset, {width, height}) {
  const r = min(inset, 12);
  ctx.beginPath();
  ctx.roundRect(inset, inset, width - 2 * inset, height - 2 * inset, r);
  stroke(ctx, '#626262', 1.5);
  ctx.beginPath();
  for (const side of [0, width]) {
    for (const edge of [0, height]) {
      const dx = side ? -1 : 1, dy = edge ? -1 : 1;
      const x = side + dx * inset, y = edge + dy * inset;
      ctx.moveTo(x + 2 * dx * r, y);
      ctx.lineTo(x + dx * r, y);
      ctx.quadraticCurveTo(x, y, x, y + dy * r);
      ctx.lineTo(x, y + 2 * dy * r);
    }
  }
  stroke(ctx, '#cacaca', 3);
}

// The dock and the painted grid use the same physical interval. The
// follow camera changes magnification while retaining a fixed metric grid.
export function gridSquareMetres(scale = 1, focus = false) {
  if (focus) return FOCUS_GRID_STEP / DEFAULT_PPM;
  return (GRID_STEP / DEFAULT_PPM) * 2 ** Math.round(Math.log2(scale));
}

function drawBench(ctx, scale, area = overview, focus = false) {
  const step = gridSquareMetres(scale, focus) * DEFAULT_PPM / scale;
  const inset = FRAME_INSET / scale;
  const interior = area.left > inset && area.right < area.width - inset &&
                   area.top > inset && area.bottom < area.height - inset;
  // The overview lattice spans the viewport. The physical frame has a
  // fixed metric inset, so clipping to it would lose rows at small scales.
  // In the follow camera only the visible part of the board is needed.
  const edge = focus ? inset : 0;
  const x0 = max(focus ? edge : step, area.left), x1 = min(area.width - edge, area.right);
  const y0 = max(focus ? edge : step, area.height - area.bottom), y1 = area.height - max(edge, area.top);
  for (const {multiple, width, color, tick} of GRID_LEVELS) {
    const pitch = step * multiple, major = multiple === 4;
    const xs = gridOffsets(x0, x1, pitch, major);
    const ys = gridOffsets(y0, y1, pitch, major).map(y => area.height - y);
    ctx.beginPath();
    for (const x of xs) line(ctx, x, edge, x, area.height - edge);
    for (const y of ys) line(ctx, edge, y, area.width - edge, y);
    stroke(ctx, color, width);
    if (major) drawIntersections(ctx, xs, ys);
    if (!interior && scale <= DETAIL_SCALE) {
      drawTicks(ctx, inset, tick, area,
        xs.filter(x => x >= inset && x <= area.width - inset),
        ys.filter(y => y >= inset && y <= area.height - inset));
    }
  }
  if (!interior) drawFrame(ctx, inset, area);
}

function drawBoard(ctx, blocks, scale) {
  drawBench(ctx, scale);
  drawObstacles(ctx, blocks, scale);
}

// Match the winding of ctx.rect after the world-to-screen Y flip.
// A single compound fill then seals the seams between adjoining slices.
function appendPolygon(ctx, points, zoom) {
  let area = 0;
  const n = points.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    area += points[i] * points[j + 1] - points[j] * points[i + 1];
  }
  ctx.moveTo(points[0] * zoom, points[1] * zoom);
  for (let i = 2; i < n; i += 2) {
    const j = area < 0 ? n - i : i;
    ctx.lineTo(points[j] * zoom, points[j + 1] * zoom);
  }
  ctx.closePath();
}

// Solid interiors clipped by the frame can be thinner than wall plates.
function isPlate(width, height, ppm) {
  return Math.abs(min(width, height) / ppm - WALL_THICKNESS) < 1e-6;
}

function drawObstacles(ctx, blocks, scale, camera = null) {
  const zoom = camera ? scale : 1;
  const ppm = DEFAULT_PPM / scale;
  const glossy = camera || scale <= DETAIL_SCALE;
  const px = W / min(ctx.canvas.width, ctx.canvas.height);
  const thickness = WALL_THICKNESS * ppm;
  const flatThickness = max(MIN_WALL_PIXELS, Math.round(thickness / px)) * px;
  const walls = [];
  // Paint the shell and mounts last so they frame the solid interiors.
  ctx.beginPath();
  for (const block of blocks) {
    const [x, y, w, h, shape] = block;
    if (camera && ((x + w) * zoom < camera.left || x * zoom > camera.right ||
                   (y + h) * zoom < camera.top || y * zoom > camera.bottom)) continue;
    if (shape?.polygon) {
      appendPolygon(ctx, shape.polygon, zoom);
    } else if (shape?.line && !glossy) {
      appendPolygon(ctx, plateCorners(shape.line, flatThickness), 1);
    } else if (shape?.line || isPlate(w, h, ppm)) {
      walls.push(block);
    } else {
      ctx.rect(x * zoom, y * zoom, w * zoom, h * zoom);
    }
  }
  ctx.fillStyle = wallInk;
  ctx.fill();
  if (glossy) {
    for (const wall of walls) drawPlate(ctx, wall, zoom, thickness * zoom);
    return;
  }
  // Snap thin walls to device pixels so all passages have equal brightness.
  for (const [x, y, w, h] of walls) {
    const width = max(MIN_WALL_PIXELS, Math.round(w / px));
    const height = max(MIN_WALL_PIXELS, Math.round(h / px));
    const left = Math.round((x + w / 2) / px - width / 2);
    const top = Math.round((y + h / 2) / px - height / 2);
    ctx.fillRect(left * px, top * px, width * px, height * px);
  }
}

// Return to the smallest board's drawing units (50 per metre) for a
// consistent wall thickness, gradient, and mounting detail at every zoom.
// Six units leave room for grid crosses and the shadow of a nearby wall.
function drawFocusBoard(ctx, {view, blocks, scale = 1}) {
  const {left, top, right, bottom} = view.bounds;
  const width = W * scale, height = H * scale;
  const area = {
    width, height,
    left: max(0, left * scale - 6), top: max(0, top * scale - 6),
    right: min(width, right * scale + 6), bottom: min(height, bottom * scale + 6),
  };
  ctx.save();
  ctx.scale(1 / scale, 1 / scale);
  drawBench(ctx, 1, area, true);
  drawObstacles(ctx, blocks, scale, area);
  ctx.restore();
}

export function plates(ctx, state) {
  if (state.view?.focus) return drawFocusBoard(ctx, state);
  // Cache in logical orientation. The main canvas rotates the finished layer.
  const width = min(ctx.canvas.width, ctx.canvas.height);
  const height = max(ctx.canvas.width, ctx.canvas.height);
  const scale = state.scale ?? 1;
  const offscreen = typeof OffscreenCanvas === 'function';
  if (!ctx.drawImage || (!offscreen && !ctx.canvas.ownerDocument)) {
    drawBoard(ctx, state.blocks, scale);
    return;
  }
  let layer = panels.get(ctx);
  if (!layer || layer.board.width !== width || layer.board.height !== height) {
    const board = offscreen ? new OffscreenCanvas(width, height) : ctx.canvas.ownerDocument.createElement('canvas');
    board.width = width;
    board.height = height;
    const surface = board.getContext('2d');
    surface.scale(width / W, height / H);
    layer = {board, surface};
    panels.set(ctx, layer);
  }
  if (layer.blocks !== state.blocks || layer.scale !== scale) {
    layer.surface.clearRect(0, 0, W, H);
    drawBoard(layer.surface, state.blocks, scale);
    layer.blocks = state.blocks;
    layer.scale = scale;
  }
  ctx.drawImage(layer.board, 0, 0, W, H);
}

export function mapThumbnail(ctx, board) {
  const {width, height} = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  const screenX = x => 12 + (width - 24) * x / board.width;
  const screenY = y => height - 9 - (height - 18) * y / board.height;
  const thickness = min(3, max(.55, 6 / (board.scale ?? 1)));
  ctx.fillStyle = wallInk;
  let shaped = false;
  ctx.beginPath();
  for (const [x, y, w, h, shape] of board.walls) {
    if (shape) {
      const points = (shape.line ?? shape.polygon).map((v, i) => i % 2 ? screenY(v) : screenX(v));
      appendPolygon(ctx, shape.line ? plateCorners(points, thickness) : points, 1);
      shaped = true;
      continue;
    }
    if (!isPlate(w, h, 1)) {
      ctx.rect(screenX(x), screenY(y + h), screenX(w) - screenX(0), screenY(0) - screenY(h));
      shaped = true;
      continue;
    }
    const dx = max(thickness, screenX(w) - screenX(0));
    const dy = max(thickness, screenY(0) - screenY(h));
    ctx.fillRect(screenX(x + w / 2) - dx / 2, screenY(y + h / 2) - dy / 2, dx, dy);
  }
  if (shaped) ctx.fill();
  for (const pose of board.poses) {
    const x = screenX(pose.x), y = screenY(pose.y);
    disc(ctx, x, y, 9, black);
    disc(ctx, x, y, 6.5, white);
  }
}
