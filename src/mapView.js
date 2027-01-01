// Both orientations share the solver's 1200 × 1700 logical coordinates.
// One projection drives the canvas and hit testing.
import { INTERACTION, VIEW_HEIGHT, VIEW_WIDTH } from './settings.js';

const MIN_SHORT_SIDE = 640;
const MAX_PIXEL_RATIO = 2;

export function shortSidePixels({ width, height, clientWidth, clientHeight }) {
  return Math.min(clientWidth || width, clientHeight || height);
}

export class MapView {
  constructor(canvas, camera = null) {
    const { width, height } = canvas;
    this.width = width;
    this.height = height;
    this.landscape = camera?.landscape ?? width > height;
    this.focus = Boolean(camera);
    this.zoom = 1;
    this.tx = this.landscape ? width : 0;
    this.ty = 0;
    this.sx = width / (this.landscape ? VIEW_HEIGHT : VIEW_WIDTH);
    this.sy = height / (this.landscape ? VIEW_WIDTH : VIEW_HEIGHT);
    if (camera) this.follow(camera);
    // Logical canvas units per CSS pixel. Touch targets follow the displayed
    // pane, independent of backing resolution, device density and camera zoom.
    this.pixel = VIEW_WIDTH / (shortSidePixels(canvas) * this.zoom);
  }

  follow({ pose, ppm, span = INTERACTION.focusSpan }) {
    // Keep the map orientation fixed as the driver turns. Pixels per metre
    // depend only on the pane size, even when the world doubles in size.
    this.center = { x: pose.x, y: pose.y };
    this.span = span;
    this.zoom = VIEW_WIDTH / (span * ppm);
    this.sx = this.sy = Math.min(this.width, this.height) * this.zoom / VIEW_WIDTH;
    const x = pose.x * ppm, y = VIEW_HEIGHT - pose.y * ppm;
    this.tx = this.width / 2 - (this.landscape ? -y : x) * this.sx;
    this.ty = this.height / 2 - (this.landscape ? x : y) * this.sy;

    const a = this.logicalPoint(0, 0);
    const b = this.logicalPoint(this.width, this.height);
    this.bounds = {
      left: Math.min(a.x, b.x), right: Math.max(a.x, b.x),
      top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y),
    };
  }

  applyTo(ctx) {
    if (this.landscape) ctx.setTransform(0, this.sy, -this.sx, 0, this.tx, this.ty);
    else ctx.setTransform(this.sx, 0, 0, this.sy, this.tx, this.ty);
  }

  // The overview tree raster writes pixels directly. Keep its inner loops
  // free of per-point object allocations.
  screenX(x, y) {
    return this.tx + (this.landscape ? -y : x) * this.sx;
  }

  screenY(x, y) {
    return this.ty + (this.landscape ? x : y) * this.sy;
  }

  logicalPoint(x, y) {
    const u = (x - this.tx) / this.sx, v = (y - this.ty) / this.sy;
    return this.landscape ? { x: v, y: -u } : { x: u, y: v };
  }
}

// The overview has a fixed aspect ratio. A follow view fills its half of
// the available space and inherits orientation from the overview's CSS.
export function sizeCanvases(canvas, overlay, pixelRatio, focus = false) {
  const bounds = overlay.getBoundingClientRect();
  const wide = bounds.width > bounds.height;
  const shorter = Math.min(bounds.width, bounds.height);
  const desired = shorter * Math.min(MAX_PIXEL_RATIO, pixelRatio);
  // Whole 12:17 blocks give the overview equal pixel scales on both axes.
  // Focus fills a pane of arbitrary shape, independently of the overview.
  const quantum = focus ? 5 : 12;
  const short = quantum * Math.max(Math.ceil(MIN_SHORT_SIDE / quantum),
    Math.round(Math.min(VIEW_WIDTH, desired) / quantum));
  const long = focus && shorter > 0
    ? Math.round(short * Math.max(bounds.width, bounds.height) / shorter)
    : short * VIEW_HEIGHT / VIEW_WIDTH;
  const width = wide ? long : short;
  const height = wide ? short : long;
  if (canvas.width !== width || canvas.height !== height || overlay.width !== width || overlay.height !== height) {
    canvas.width = overlay.width = width;
    canvas.height = overlay.height = height;
  }
  return focus ? getComputedStyle(overlay).getPropertyValue('--map-orientation').trim() === 'landscape' : wide;
}
