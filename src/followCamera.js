// Manual zoom is stored in metres per vehicle until Plots closes.
// The automatic fit follows the marker as the vehicle bends or the pane resizes.
import { shortSidePixels } from './mapView.js';
import { markerFit } from './render/goalHandle.js';
import { INTERACTION } from './settings.js';

export class FollowCamera {
  constructor(canvas) {
    this.canvas = canvas;
    this.spans = new Map();
  }

  resetZoom() {
    this.spans.clear();
    this.fit = null;
  }

  zoomBy(vehicle, factor) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    // Start the first pinch from the last painted fit. Further input can
    // arrive before the next frame, so accumulate it on the manual span.
    const {initial, closest} = this.fit?.vehicle === vehicle
      ? this.fit : markerFit(vehicle, 0, shortSidePixels(this.canvas));
    const span = Math.max(closest, this.spans.get(vehicle) ?? initial);
    this.spans.set(vehicle, Math.max(closest, Math.min(Math.max(INTERACTION.maxFocusSpan, 2 * initial), span / factor)));
  }

  frame(state, landscape) {
    const { vehicle, ppm, pointer, view, trip } = state;
    // Keep the entire projection fixed during a committed edit.
    if (pointer.down && view?.focus) return {pose: view.center, ppm, landscape, span: view.span};

    const pose = trip.pose;
    const side = shortSidePixels(this.canvas);
    const k = pose.k ?? 0;
    if (this.fit?.vehicle !== vehicle || this.fit?.side !== side || this.fit?.k !== k) {
      this.fit = {vehicle, side, k, ...markerFit(vehicle, k, side)};
    }
    const span = Math.max(this.fit.closest, this.spans.get(vehicle) ?? this.fit.initial);
    return {pose, ppm, landscape, span};
  }
}
