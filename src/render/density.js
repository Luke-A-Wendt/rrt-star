// Both trees contribute to the same blue exposure. Detached branches are
// gray and only show through where no live branch has contributed.
import {MapView} from '../mapView.js';
import {background} from './canvas.js';

const BASE_EXPOSURE = 166;
const POPULATION_PER_PIXEL = 5;
const JOIN_FLASH = 510;
const DETACHED_EDGE = 86;
const DETACHED_NODE = 117;
const LARGE_DOT_SCALE = .63;

// 256 units = one optical depth. At 8, residual transparency is below 1/255.
const GRAY_START = 2048;
const BLUE_LIMIT = GRAY_START - 1;
const {min, max, abs} = Math;

// Use native byte order for a single word write per pixel. The palette
// already includes the board background and highlights busy corridors.
function buildPalette() {
  // Match the solid black board when no live branches occupy a pixel.
  const base = parseInt(background.slice(1, 3), 16);
  const table = new Uint32Array(GRAY_START + 256);
  const rgba = new Uint8ClampedArray(table.buffer);
  for (let i = 0; i < GRAY_START; i++) {
    const alpha = -Math.expm1(-i / 256);
    const hot = alpha ** 4;
    const glow = 1 - (1 - alpha) ** 1.6;
    const k = i * 4;
    rgba[k] = base + 38 * alpha + 76 * hot * hot;
    rgba[k + 1] = base + 141 * alpha + 51 * hot;
    rgba[k + 2] = base + (255 - base) * glow;
    rgba[k + 3] = 255;
  }
  for (let i = 0; i < 256; i++) {
    const k = 4 * (GRAY_START + i);
    rgba[k] = rgba[k + 1] = rgba[k + 2] = base + i * .44;
    rgba[k + 3] = 255;
  }
  return table;
}

const colors = buildPalette();
const rasters = new WeakMap();

class TreeRaster {
  constructor(ctx, width, height) {
    this.width = width;
    this.height = height;
    this.view = new MapView({width, height});
    this.frame = ctx.createImageData(width, height);
    this.pixels = new Uint32Array(this.frame.data.buffer);
    this.blue = new Uint16Array(width * height);
    this.gray = new Uint8ClampedArray(width * height);
    this.marks = new WeakMap();
    this.scratch = [];
  }

  // Retained paths are immutable. Save their pixel footprints by identity
  // so pruning a path also releases its cached marks.
  projectPath(path, view) {
    const {width, height, scratch} = this;
    scratch.length = 0;
    const last = path.length - 2;
    let x = view.screenX(path[0], path[1]), y = view.screenY(path[0], path[1]);
    // Preserve every sample for the close-up, every other for the overview.
    const stride = view.focus ? 2 : 4;
    for (let j = 0; j < last; j += stride) {
      const k = min(last, j + stride);
      const endX = view.screenX(path[k], path[k + 1]);
      const endY = view.screenY(path[k], path[k + 1]);
      recordSegment(scratch, width, height, x, y, endX - x, endY - y);
      x = endX;
      y = endY;
    }
    // A moving camera needs fresh pixels. Reuse one temporary buffer for
    // all visible edges without changing the overview's retained footprints.
    if (view.focus) return scratch;
    const points = Uint32Array.from(scratch);
    this.marks.set(path, points);
    return points;
  }

  accumulate(tree, depth, view) {
    const {p: pool, edges, nodes} = tree;
    const {width, height} = this;
    const largeDot = view.sx > LARGE_DOT_SCALE;
    const bounds = view.focus && tree.index?.rect;
    for (let i = 0; i < pool.n; i++) {
      const id = pool.ids[i], edge = edges[id];
      // Use the same edge bounds as driveIndex. Curves can enter the view
      // even when both endpoints lie outside it.
      if (bounds && edge && outsideView(bounds, id, view.bounds)) continue;
      const node = nodes[id];
      const live = node.live !== false;
      const density = live ? this.blue : this.gray;
      const limit = live ? BLUE_LIMIT : 255;
      const flash = live && node.joinedAt != null ? max(0, 1 - (tree.t - node.joinedAt)) : 0;
      const amount = live ? depth + JOIN_FLASH * flash : DETACHED_EDGE;
      if (edge) {
        const cached = !view.focus && this.marks.get(edge.path);
        const points = cached || this.projectPath(edge.path, view);
        depositEdge(points, density, width, amount, limit);
      }

      // Also expose the node center. Use a 2×2 dot only at high resolution.
      const x = Math.floor(view.screenX(pool.x[i], pool.y[i]));
      const y = Math.floor(view.screenY(pool.x[i], pool.y[i]));
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const index = y * width + x;
      const bias = live ? amount * (largeDot ? 1.15 : 1.85) : DETACHED_NODE;
      density[index] = min(limit, density[index] + bias);
      if (largeDot && x + 1 < width && y + 1 < height) {
        density[index + 1] = min(limit, density[index + 1] + bias);
        density[index + width] = min(limit, density[index + width] + bias);
        density[index + width + 1] = min(limit, density[index + width + 1] + bias);
      }
    }
  }

  draw(ctx, state) {
    const {gray, blue, pixels} = this;
    gray.fill(0);
    blue.fill(0);
    const total = state.p.n + (state.reverse?.p.n ?? 0);
    const depth = BASE_EXPOSURE / Math.sqrt(1 + total / (POPULATION_PER_PIXEL * min(this.width, this.height)));
    const view = state.view?.focus ? state.view : this.view;
    this.accumulate(state, depth, view);
    if (state.reverse) this.accumulate(state.reverse, depth, view);
    for (let i = 0; i < blue.length; i++) pixels[i] = colors[blue[i] || GRAY_START + gray[i]];
    ctx.putImageData(this.frame, 0, 0);
  }
}

function outsideView(rect, id, {left, right, top, bottom}) {
  const k = id * 8;
  return rect[k] > right || rect[k + 2] < left || rect[k + 1] > bottom || rect[k + 3] < top;
}

// Sample once per pixel along the dominant axis. Each 32-bit mark packs
// a pixel index, a neighbor direction bit and seven bits of coverage.
function recordSegment(scratch, width, height, x, y, dx, dy) {
  // In follow mode either endpoint can be outside the camera. Clip before
  // packing a pixel index so a sample never wraps to an adjacent row.
  if ((x < 0 && x + dx < 0) || (x >= width && x + dx >= width) ||
      (y < 0 && y + dy < 0) || (y >= height && y + dy >= height)) return;
  const steps = max(abs(dx), abs(dy));
  const inverse = steps > 0 ? 1 / steps : 0;
  const vertical = abs(dx) < abs(dy);
  const axis = vertical ? y : x;
  const sign = (vertical ? dy : dx) < 0 ? -1 : 1;
  const first = sign > 0 ? Math.ceil(axis) : Math.floor(axis);
  const offset = sign * (first - axis);
  let position = (vertical ? x : y) + offset * (vertical ? dx : dy) * inverse;
  let base = (vertical ? width : 1) * first;
  const delta = (vertical ? dx : dy) * inverse;
  const increment = (vertical ? width : 1) * sign;
  const stride = vertical ? 1 : width;
  const axisBit = vertical ? 128 : 0;
  const axisEnd = vertical ? width * height : width;
  const crossEnd = vertical ? width : height;
  for (let t = offset; t < steps; t++, base += increment, position += delta) {
    if (base < 0 || base >= axisEnd || position < 0 || position >= crossEnd) continue;
    // The last row/column has no neighbour beyond it. Encode the final
    // pixel as the second sample of the last valid pair instead.
    const integer = min(position | 0, crossEnd - 2);
    const index = base + integer * stride;
    const weight = min(127, Math.round((position - integer) * 127));
    scratch.push((index << 8) | axisBit | weight);
  }
}

function depositEdge(points, density, width, amount, limit) {
  const weight = amount / 127;
  for (let j = 0; j < points.length; j++) {
    const mark = points[j];
    const index = mark >>> 8;
    const next = index + ((mark & 128) ? 1 : width);
    const part = (mark & 127) * weight;
    density[index] = min(limit, density[index] + amount - part + .5);
    density[next] = min(limit, density[next] + part + .5);
  }
}

export function drawTrees(ctx, state) {
  const {width, height} = ctx.canvas;
  let raster = rasters.get(ctx);
  if (!raster || raster.width !== width || raster.height !== height) {
    raster = new TreeRaster(ctx, width, height);
    rasters.set(ctx, raster);
  }
  raster.draw(ctx, state);
}
