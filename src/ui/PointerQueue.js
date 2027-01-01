import { MapView } from '../mapView.js';

const DRAG_THRESHOLD = 8; // CSS pixels of one-finger motion before committing to an edit
const MIN_SEPARATION = 8; // keep crossed fingers from producing an infinite zoom

// Capture on the transparent overlay. Keep coordinates independent of the
// backing resolution of the canvas that paints the trees.
export function mapPoint(overlay, event, projection) {
  const bounds = overlay.getBoundingClientRect();
  const view = projection ?? new MapView(bounds);
  return view.logicalPoint(
    (event.clientX - bounds.left) * (view.width / bounds.width),
    (event.clientY - bounds.top) * (view.height / bounds.height),
  );
}

function distance(a, b) {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

/**
 * Browser events can arrive faster than solver frames. Retain even a complete
 * tap between frames and every stroke segment, including coalesced pen events.
 * Only committed one-pointer gestures reach the planner.
 */
export class PointerQueue {
  constructor(overlay, currentView = () => null, zoomBy = null) {
    this.currentView = currentView;
    this.overlay = overlay;
    this.zoomBy = zoomBy;
    this.touches = new Map();
    this.pending = [];
    this.active = null;
    this.gesture = 0;

    overlay.addEventListener('pointerdown', event => this.begin(event));
    overlay.addEventListener('pointermove', event => this.record(event));
    overlay.addEventListener('pointerup', event => this.record(event, true));
    overlay.addEventListener('contextmenu', event => event.preventDefault());
    overlay.addEventListener('wheel', event => this.wheel(event), { passive: false });
    for (const name of ['pointercancel', 'lostpointercapture']) {
      overlay.addEventListener(name, event => {
        this.touches.delete(event.pointerId);
        if (this.active?.id === event.pointerId) this.cancelStroke();
      });
    }
    window.addEventListener('blur', () => this.clear());
  }

  get busy() {
    return Boolean(this.touches.size || this.pending.length);
  }

  clear() {
    this.touches.clear();
    this.pending.length = 0;
    this.active = null;
  }

  cancelStroke() {
    // The active stroke is always last. Preserve earlier completed taps.
    if (this.active) this.pending.pop();
    this.active = null;
  }

  begin(event) {
    if (event.button > 0) return;
    const touch = event.pointerType === 'touch' && this.zoomBy && this.currentView()?.focus;
    if (touch && this.touches.size) {
      // A second contact takes over the whole gesture. No new stroke
      // starts when one finger lifts, even if the other keeps moving.
      event.preventDefault();
      this.overlay.setPointerCapture(event.pointerId);
      this.touches.set(event.pointerId, event);
      this.cancelStroke();
      return;
    }
    if (this.active || this.touches.size || event.isPrimary === false) return;
    event.preventDefault();
    this.overlay.focus({ preventScroll: true });
    this.overlay.setPointerCapture(event.pointerId);
    if (touch) this.touches.set(event.pointerId, event);
    const origin = mapPoint(this.overlay, event, this.currentView());
    this.active = {
      id: event.pointerId,
      gesture: ++this.gesture,
      origin,
      point: origin,
      points: [],
      ended: false,
      waiting: touch ? event : null,
    };
    this.pending.push(this.active);
  }

  pinch(event) {
    const [first, second] = this.touches.values();
    this.touches.set(event.pointerId, event);
    if (!second || !this.currentView()?.focus) return;
    const previous = Math.max(MIN_SEPARATION, distance(first, second));
    const current = Math.max(MIN_SEPARATION, distance(
      this.touches.get(first.pointerId), this.touches.get(second.pointerId)));
    if (current !== previous) this.zoomBy(current / previous);
  }

  wheel(event) {
    if (!this.zoomBy || !this.currentView()?.focus || !event.deltaY) return;
    event.preventDefault();
    if (this.busy) return;
    // Trackpad pinches arrive as small Ctrl+wheel deltas. Ordinary
    // wheels may report their motion in lines or whole pages.
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 120 : 1;
    const exponent = -event.deltaY * unit * (event.ctrlKey ? .01 : .002);
    this.zoomBy(Math.exp(Math.max(-1, Math.min(1, exponent))));
  }

  record(event, ended = false) {
    const active = this.active;
    if (this.touches.has(event.pointerId)) {
      if (ended) this.touches.delete(event.pointerId);
      else if (!active) {
        this.pinch(event);
        return;
      } else this.touches.set(event.pointerId, event);
    }
    if (!active || event.pointerId !== active.id) return;

    // A stationary first finger is neither a cut nor a marker grab. If
    // the vehicle moved while we waited, use the same view for both ends.
    if (active.waiting) {
      if (!ended && distance(event, active.waiting) < DRAG_THRESHOLD) return;
      active.origin = active.point = mapPoint(this.overlay, active.waiting, this.currentView());
      active.waiting = null;
    }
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
    if (!first || first.waiting) return { down: false };

    const { gesture, origin, point, points } = first;
    first.points = [];
    if (first.ended) this.pending.shift();
    return { down: true, gesture, origin, ...point, points };
  }
}
