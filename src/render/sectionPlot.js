// The Poincare plot: one dot for every crossing of the plane, in the (R, Z) plane with equal
// scales, inside a frame with ticks.
//
//   drag               move
//   wheel / pinch      zoom about the pointer
//   double click       back to the whole cross-section
//
// The dots are written straight into the pixels of the canvas (several hundred thousand of them
// would be too slow as individual rectangles). The coordinate axes (frame, ticks, numbers and the
// titles R and Z) and the mark of the magnetic axis are drawn over them. The axes can be switched
// off; the dots then stay where they were, inside the frame that is no longer drawn.
//
// The same drawing makes the saved image, on a larger canvas of its own (exportImage()).

import { cropCanvas, exportMargin, grow, opaqueBounds } from '../export.js';

const MARGIN = { left: 76, right: 30, bottom: 78 };   // CSS pixels around the frame; the top margin comes from the page
const FILL = 0.9;                                    // part of the frame the home view fills
const ZOOM_OUT = 0.5, ZOOM_IN = 4000;                // zoom limits relative to the home view
const FONT = 'Manrope, system-ui, sans-serif';

/**
 * Tick positions in [lo, hi] and the digits their labels need. The step is 1, 2 or 5 times a power
 * of ten, chosen so that the number of ticks comes closest to `wanted`.
 */
function ticks(lo, hi, wanted) {
  const power = Math.floor(Math.log10((hi - lo) / wanted));
  let best = null;
  for (let p = power + 1; p >= power - 1; p--) {
    for (const m of [5, 2, 1]) {                  // from coarse to fine: a tie goes to the coarser step
      const step = m * 10 ** p;
      const first = Math.ceil(lo / step - 1e-9), last = Math.floor(hi / step + 1e-9);
      const miss = Math.abs(last - first + 1 - wanted);
      if (!best || miss < best.miss) best = { miss, step, first, last, digits: Math.max(0, -p) };
    }
  }
  const values = [];
  for (let k = best.first; k <= best.last; k++) values.push(k * best.step);
  return { values, digits: best.digits };
}

const label = (value, digits) => (Object.is(+value.toFixed(digits), -0) ? 0 : value).toFixed(digits).replace('-', '−');

/** [r, g, b] in 0..1 as one pixel of an ImageData seen through a Uint32Array (little-endian). */
export function pixel([r, g, b]) {
  return ((255 << 24) | (Math.round(b * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(r * 255)) >>> 0;
}

export class SectionPlot {
  /**
   * @param canvas
   * @param options { dotPx: dot size in CSS pixels,
   *                  topInset(): CSS pixels to keep free above the frame (title, view switch) }
   */
  constructor(canvas, options) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dotPx = options.dotPx;
    this.topInset = options.topInset || (() => 0);

    this.lines = [];              // what is plotted: { points: Float64Array (R, Z in turn), count, color: pixel }
    this.shownLines = 0;          // only the first lines, and of each only the first crossings, are shown
    this.shownTurns = 0;
    this.frame = null;            // { rMin, rMax, zMin, zMax }: the region the home view shows
    this.mark = null;             // [R, Z] of the magnetic axis in this plane, or null
    this.showAxes = true;         // frame, ticks, numbers and axis titles

    this.centre = [0, 0];         // the point (R, Z) in the middle of the frame
    this.scale = 1;               // CSS pixels per metre
    this.homeScale = 1;
    this.home = true;             // showing the home view: it then follows the frame and the window size

    this.box = { x: 0, y: 0, w: 1, h: 1 };     // the frame on the canvas, CSS pixels
    this.screen = null;           // where the plot is drawn: see _target()
    this.replot = true;           // the dots have to be drawn again from the start
    this.requested = false;

    const css = getComputedStyle(document.documentElement);
    this.colors = {
      ink: css.getPropertyValue('--ink').trim() || '#26212c',
      muted: css.getPropertyValue('--muted').trim() || '#756d7d',
      line: css.getPropertyValue('--line-strong').trim() || '#cfc4b2',
    };

    new ResizeObserver(() => this.resize()).observe(canvas);
    if (document.fonts) document.fonts.ready.then(() => this._request());
    this._attach();
  }

  // ---- what to show ------------------------------------------------------------------------

  /** The lines to plot; the array and its entries are read again at every redraw. */
  setLines(lines) { this.lines = lines; this.invalidate(); }

  /** Show the first `lines` lines, the first `turns` crossings of each. */
  show(lines, turns) {
    if (lines === this.shownLines && turns === this.shownTurns) return;
    this.shownLines = lines; this.shownTurns = turns;
    this.invalidate();
  }

  setFrame(frame) {
    this.frame = frame;
    this._layout();
    if (this.home) this._fit();
    this.invalidate();
  }

  /** Where the magnetic axis crosses the plane; null for no mark. */
  setMark(mark) { this.mark = mark; this._request(); }

  /** Frame, ticks, numbers and axis titles on or off; the dots stay where they are. */
  setShowAxes(on) { this.showAxes = on; this._request(); }

  /** Line `index` has `count` new crossings, starting with its `from`-th. */
  add(index, from, count) {
    if (!this.replot && this.screen && index < this.shownLines) {
      this._plot(this.screen, this.lines[index], from, Math.min(from + count, this.shownTurns));
    }
    this._request();
  }

  /** Everything changed: draw all dots again. */
  invalidate() { this.replot = true; this._request(); }

  resetView() {
    this.home = true;
    if (this.frame) this._fit();
    this.invalidate();
  }

  // ---- layout ------------------------------------------------------------------------------

  resize() {
    const { canvas } = this;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;                       // hidden
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    this.screen = this._target(this.ctx, canvas.width / w);
    this._layout();
    if (this.home && this.frame) this._fit();
    this.invalidate();
  }

  _layout() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const top = this.topInset();
    this.box = {
      x: MARGIN.left, y: top,
      w: Math.max(20, w - MARGIN.left - MARGIN.right), h: Math.max(20, h - top - MARGIN.bottom),
    };
    const f = this.frame;
    if (f) this.homeScale = FILL * Math.min(this.box.w / (f.rMax - f.rMin), this.box.h / (f.zMax - f.zMin));
  }

  _fit() {
    const f = this.frame;
    this.centre = [0.5 * (f.rMin + f.rMax), 0.5 * (f.zMin + f.zMax)];
    this.scale = this.homeScale;
  }

  /** The part of the (R, Z) plane inside the frame, in metres. */
  get range() {
    const { box, centre, scale } = this;
    return {
      rMin: centre[0] - 0.5 * box.w / scale, rMax: centre[0] + 0.5 * box.w / scale,
      zMin: centre[1] - 0.5 * box.h / scale, zMax: centre[1] + 0.5 * box.h / scale,
    };
  }

  // ---- drawing -----------------------------------------------------------------------------

  _request() {
    if (this.requested) return;
    this.requested = true;
    requestAnimationFrame(() => { this.requested = false; this._draw(); });
  }

  /**
   * Somewhere to draw the plot: a 2D context, `dpr` of its pixels per CSS pixel of the layout, the
   * width of the frame and the ticks in its pixels, and an image of the same size for the dots
   * (pixels: one Uint32 per pixel).
   */
  _target(ctx, dpr, line = 1) {
    const { width, height } = ctx.canvas;
    const image = ctx.createImageData(width, height);
    return { ctx, dpr, line, width, height, image, pixels: new Uint32Array(image.data.buffer) };
  }

  _draw() {
    const target = this.screen;
    if (!target) return;
    if (this.replot) {
      this.replot = false;
      target.pixels.fill(0);
      this._plotAll(target);
    }
    target.ctx.putImageData(target.image, 0, 0);
    this._decorate(target);
  }

  /** All dots that are shown; of line i at most counts[i] (default: all that are there). */
  _plotAll(target, counts = null) {
    const n = Math.min(this.shownLines, this.lines.length);
    for (let i = 0; i < n; i++) {
      const line = this.lines[i];
      if (line) this._plot(target, line, 0, Math.min(counts ? counts[i] : line.count, line.count, this.shownTurns));
    }
  }

  /** Write the dots of crossings from..to of a line into the pixels of a target. */
  _plot(target, line, from, to) {
    if (!line || !this.frame) return;
    const { pixels, dpr, width } = target;
    const { box } = this;
    const { points, color } = line;
    const size = Math.max(1, Math.round(this.dotPx * dpr));
    const s = this.scale * dpr;
    // device pixel of the top left corner of a dot at (R, Z):  x = ax + s R,  y = ay - s Z
    const ax = (box.x + 0.5 * box.w) * dpr - s * this.centre[0] - 0.5 * size + 0.5;
    const ay = (box.y + 0.5 * box.h) * dpr + s * this.centre[1] - 0.5 * size + 0.5;
    // dots stay inside the frame
    const x0 = Math.ceil(box.x * dpr), x1 = Math.floor((box.x + box.w) * dpr) - size;
    const y0 = Math.ceil(box.y * dpr), y1 = Math.floor((box.y + box.h) * dpr) - size;
    for (let k = from; k < to; k++) {
      const x = Math.floor(ax + s * points[2 * k]), y = Math.floor(ay - s * points[2 * k + 1]);
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      for (let dy = 0, o = y * width + x; dy < size; dy++, o += width) {
        for (let dx = 0; dx < size; dx++) pixels[o + dx] = color;
      }
    }
  }

  /** The coordinate axes (if they are shown) and the mark of the magnetic axis, over the dots. */
  _decorate(target) {
    const { ctx, dpr, line } = target;
    const { box, colors } = this;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // lines that cover whole pixels: an odd width centred on a pixel, an even one on a pixel edge
    const crisp = v => (Math.round(v * dpr) + 0.5 * (line % 2)) / dpr;
    const left = crisp(box.x), right = crisp(box.x + box.w), top = crisp(box.y), bottom = crisp(box.y + box.h);
    const toX = R => box.x + 0.5 * box.w + (R - this.centre[0]) * this.scale;
    const toY = Z => box.y + 0.5 * box.h - (Z - this.centre[1]) * this.scale;

    if (this.showAxes) {
      ctx.lineWidth = line / dpr;
      ctx.strokeStyle = colors.line;
      ctx.strokeRect(left, top, right - left, bottom - top);
    }

    if (this.frame && this.showAxes) {
      const { rMin: rLo, rMax: rHi, zMin: zLo, zMax: zHi } = this.range;

      ctx.fillStyle = colors.muted;
      ctx.font = `500 11.5px ${FONT}`;
      ctx.beginPath();
      const rTicks = ticks(rLo, rHi, Math.max(3, box.w / 110));
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      for (const R of rTicks.values) {
        const x = crisp(toX(R));
        ctx.moveTo(x, bottom); ctx.lineTo(x, bottom + 5);
        ctx.fillText(label(R, rTicks.digits), x, bottom + 9);
      }
      const zTicks = ticks(zLo, zHi, Math.max(3, box.h / 90));
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      for (const Z of zTicks.values) {
        const y = crisp(toY(Z));
        ctx.moveTo(left, y); ctx.lineTo(left - 5, y);
        ctx.fillText(label(Z, zTicks.digits), left - 9, y);
      }
      ctx.stroke();

      // axis titles: the symbol in italics, the unit upright
      const title = (symbol, x, y, angle) => {
        ctx.save();
        ctx.translate(x, y); ctx.rotate(angle);
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.font = `italic 600 12.5px ${FONT}`;
        const a = ctx.measureText(symbol).width;
        ctx.font = `500 12px ${FONT}`;
        const b = ctx.measureText(' (m)').width;
        ctx.fillText(' (m)', 0.5 * (a - b), 0);
        ctx.font = `italic 600 12.5px ${FONT}`;
        ctx.fillText(symbol, -0.5 * (a + b), 0);
        ctx.restore();
      };
      title('R', box.x + 0.5 * box.w, box.y + box.h + 38, 0);
      title('Z', box.x - 56, box.y + 0.5 * box.h, -0.5 * Math.PI);
    }

    if (this.frame && this.mark) {
      const x = toX(this.mark[0]), y = toY(this.mark[1]);
      if (x > box.x + 6 && x < box.x + box.w - 6 && y > box.y + 6 && y < box.y + box.h - 6) {
        ctx.strokeStyle = colors.ink;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x - 5, y); ctx.lineTo(x + 5, y);
        ctx.moveTo(x, y - 5); ctx.lineTo(x, y + 5);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // ---- saving ------------------------------------------------------------------------------

  /**
   * The plot as an image with a transparent background, `scale` image pixels per CSS pixel: the
   * frame with its numbers and titles and a small margin, or without the axes the inside of the
   * frame alone. Dots, lines and text grow with the scale, so the image looks like the screen.
   * @param counts  crossings per line to include (default: all that are there)
   * @returns a canvas
   */
  exportImage(scale, counts = null) {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    // the frame one CSS pixel wide, as on a screen without high resolution: a line of one image
    // pixel would be very thin in print
    const dpr = canvas.width / w;
    const target = this._target(canvas.getContext('2d'), dpr, Math.max(1, Math.round(dpr)));
    this._plotAll(target, counts);
    target.ctx.putImageData(target.image, 0, 0);
    this._decorate(target);

    const { box } = this;
    let rect;
    if (this.showAxes) {
      const bounds = opaqueBounds(target.ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      rect = grow(bounds, exportMargin(dpr), canvas.width, canvas.height);
    } else {
      // the pixels the dots may cover (see _plot)
      const x = Math.ceil(box.x * dpr), y = Math.ceil(box.y * dpr);
      rect = { x, y, width: Math.floor((box.x + box.w) * dpr) - x, height: Math.floor((box.y + box.h) * dpr) - y };
    }
    return cropCanvas(canvas, rect);
  }

  // ---- moving and zooming ------------------------------------------------------------------

  _zoomAt(px, py, factor) {
    const { box } = this;
    const scale = Math.min(Math.max(this.scale * factor, ZOOM_OUT * this.homeScale), ZOOM_IN * this.homeScale);
    // the point under the pointer stays where it is
    const dx = px - (box.x + 0.5 * box.w), dy = py - (box.y + 0.5 * box.h);
    this.centre[0] += dx / this.scale - dx / scale;
    this.centre[1] -= dy / this.scale - dy / scale;
    this.scale = scale;
    this.home = false;
    this.invalidate();
  }

  _attach() {
    const el = this.canvas;
    let dragging = false, lastX = 0, lastY = 0;
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      dragging = true; lastX = e.clientX; lastY = e.clientY;
      el.setPointerCapture(e.pointerId);
      el.classList.add('dragging');
    });
    el.addEventListener('pointermove', e => {
      if (!dragging) return;
      this.centre[0] -= (e.clientX - lastX) / this.scale;
      this.centre[1] += (e.clientY - lastY) / this.scale;
      lastX = e.clientX; lastY = e.clientY;
      this.home = false;
      this.invalidate();
    });
    const end = e => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('dragging');
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', e => {
      e.preventDefault();
      // pixels for a mouse wheel or two-finger scroll; a pinch arrives as ctrl + wheel with small deltas
      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 16; else if (e.deltaMode === 2) delta *= 400;
      if (e.ctrlKey) delta *= 6;
      this._zoomAt(e.offsetX, e.offsetY, Math.exp(-delta * 0.0012));
    }, { passive: false });
    el.addEventListener('dblclick', () => this.resetView());
  }
}
