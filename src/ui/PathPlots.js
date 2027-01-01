// Split view. The trip keeps running while the user reviews an
// earlier section of the path, and the main controls remain usable.
import { INTERACTION, LIMITS } from '../settings.js';
import { chartArea, chartWindow, drawPathChart } from '../render/pathChart.js';
import { PathHistory } from './PathHistory.js';

export class PathPlots {
  constructor(element) {
    this.history = new PathHistory();
    this.span = INTERACTION.plotSpan;
    this.toggle = element('plot-toggle');
    this.focusTitle = this.toggle.title;
    this.focusLabel = this.toggle.getAttribute('aria-label');
    this.panel = element('plot-panel');
    this.canvas = element('path-chart');
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.open = false;
    this.reviewStart = null;

    this.toggle.onclick = () => this.setOpen(!this.open);
    document.addEventListener('keydown', event => {
      if (this.open && event.key === 'Escape' && !event.target?.closest?.('dialog')) this.setOpen(false);
    });
    this.bindNavigation();
  }

  setOpen(open) {
    this.open = open;
    this.drag = null;
    this.reviewStart = null;
    this.toggle.setAttribute('aria-expanded', String(open));
    this.toggle.title = open ? 'Return to the full map (Esc)' : this.focusTitle;
    this.toggle.setAttribute('aria-label', open ? 'Leave Focus and return to the full map' : this.focusLabel);
    if (!open) this.toggle.focus({ preventScroll: true });
    this.panel.inert = !open;
    this.panel.setAttribute('aria-hidden', String(!open));
    if (open) {
      this.paint(true);
      this.canvas.focus({ preventScroll: true });
    }
  }

  update(state) {
    if (this.history.startsNewTrip(state)) {
      this.drag = null;
      this.reviewStart = null;
    }
    const limitsChanged = this.history.a !== state.a || this.history.b !== state.b
      || this.history.minimumGap !== state.clearance;
    const changed = this.history.update(state);
    if (limitsChanged) {
      this.canvas.setAttribute('aria-label',
        'Distance traveled in metres. Curvature limits ±' + state.a + ' per metre. ' +
        'Curvature rate limits ±' + state.b + ' per square metre. ' +
        'Minimum wall clearance ' + (state.clearance ?? LIMITS.wallClearance) + ' metres.');
    }
    if (this.open) this.paint(changed);
  }

  paint(changed) {
    if (!this.history.samples.length) return;
    const { width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    } else if (!changed && width === this.width && height === this.height) {
      return;
    }
    this.width = width;
    this.height = height;
    this.ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
    const view = chartWindow(this.history, this.span, this.reviewStart);
    this.start = view.start;
    this.first = view.first;
    this.latest = view.latest;
    this.metresPerPixel = this.span / chartArea(width).width;
    this.canvas.classList.toggle('scrollable', this.latest > this.first);
    drawPathChart(this.ctx, width, height, view, this.history);
  }

  // null follows the newest point. Otherwise pin an absolute distance
  // so new travel cannot move the section being inspected.
  seek(start) {
    this.reviewStart = start === null || start >= this.latest ? null : Math.max(this.first, start);
    this.paint(true);
  }

  bindNavigation() {
    const canvas = this.canvas;
    canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.isPrimary === false || this.latest <= this.first) return;
      canvas.setPointerCapture(event.pointerId);
      this.drag = { id: event.pointerId, x: event.clientX, start: this.start };
    });
    canvas.addEventListener('pointermove', event => {
      if (!this.drag || event.pointerId !== this.drag.id) return;
      const delta = this.drag.x - event.clientX;
      if (!this.drag.moved && Math.abs(delta) < 4) return;
      this.drag.moved = true;
      this.seek(this.drag.start + delta * this.metresPerPixel);
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(name, event => {
        if (event.pointerId !== this.drag?.id) return;
        const tapped = name === 'pointerup' && !this.drag.moved;
        this.drag = null;
        if (tapped && this.reviewStart !== null) this.seek(null);
      });
    }
    canvas.addEventListener('wheel', event => {
      if (this.latest <= this.first || event.ctrlKey || event.metaKey) return;
      const delta = event.deltaX || (event.shiftKey ? event.deltaY : 0);
      if (!delta) return;
      event.preventDefault();
      this.seek(this.start + delta * this.metresPerPixel);
    }, { passive: false });
    canvas.addEventListener('keydown', event => {
      switch (event.key) {
        case 'ArrowLeft': this.seek(this.start - this.span / 4); break;
        case 'ArrowRight': this.seek(this.start + this.span / 4); break;
        case 'Home': this.seek(this.first); break;
        case 'End': this.seek(null); break;
        default: return;
      }
      event.preventDefault();
    });
  }
}
