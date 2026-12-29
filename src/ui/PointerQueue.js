import { MapView } from '../mapView.js';

// Capture on the transparent overlay. Keep coordinates independent of the
// backing resolution of the canvas that paints the trees.
function mapPoint(overlay, event, projection) {
  const bounds = overlay.getBoundingClientRect();
  const view = projection ?? new MapView(bounds);
  return view.logicalPoint(
    (event.clientX - bounds.left) * (view.width / bounds.width),
    (event.clientY - bounds.top) * (view.height / bounds.height),
  );
}

/**
 * Browser events can arrive faster than solver frames. Retain even a complete
 * tap between frames and every stroke segment, including coalesced pen events.
 * The planner decides whether a gesture cuts, moves or rotates a marker.
 */
export class PointerQueue {
  constructor(overlay, currentView = () => null) {
    this.currentView = currentView;
    this.overlay = overlay;
    this.pending = [];
    this.active = null;
    this.gesture = 0;

    overlay.addEventListener('pointerdown', event => this.begin(event));
    overlay.addEventListener('pointermove', event => this.record(event));
    overlay.addEventListener('pointerup', event => this.record(event, true));
    overlay.addEventListener('contextmenu', event => event.preventDefault());
    for (const name of ['pointercancel', 'lostpointercapture']) {
      overlay.addEventListener(name, event => {
        if (this.active?.id === event.pointerId) this.clear();
      });
    }
    window.addEventListener('blur', () => this.clear());
  }

  get busy() {
    return Boolean(this.active || this.pending.length);
  }

  clear() {
    this.pending.length = 0;
    this.active = null;
  }

  begin(event) {
    if (this.active || event.button > 0 || event.isPrimary === false) return;
    event.preventDefault();
    this.overlay.focus({ preventScroll: true });
    const origin = mapPoint(this.overlay, event, this.currentView());
    this.overlay.setPointerCapture(event.pointerId);
    this.active = {
      id: event.pointerId,
      gesture: ++this.gesture,
      origin,
      point: origin,
      points: [],
      ended: false,
    };
    this.pending.push(this.active);
  }

  record(event, ended = false) {
    const active = this.active;
    if (!active || event.pointerId !== active.id) return;

    const append = sample => {
      const point = mapPoint(this.overlay, sample, this.currentView());
      if (point.x !== active.point.x || point.y !== active.point.y) active.points.push(point);
      active.point = point;
    };
    for (const sample of event.getCoalescedEvents?.() || []) append(sample);
    append(event);
    if (ended) {
      active.ended = true;
      this.active = null;
    }
  }

  consume() {
    const first = this.pending[0];
    if (!first) return { down: false };

    const { gesture, origin, point, points } = first;
    first.points = [];
    if (first.ended) this.pending.shift();
    return { down: true, gesture, origin, ...point, points };
  }
}
