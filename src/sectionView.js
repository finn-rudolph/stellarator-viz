// The 2D view: a Poincare section. It chooses the field lines, has them followed by a few
// workers, keeps their crossings of the plane and plots them.
//
//   field, seed                     ->  start points (asked from the computation worker, which
//                                       knows the last closed surface)
//   start points, phi, lines, turns ->  a target for the section workers
//   crossings from the workers      ->  the plot
//
// A new field, new start points or another plane give a new picture; the old one stays on screen
// until the first dots of the new one arrive. More lines or more turns continue the picture.
// Nothing is computed while the view is hidden.

import * as CFG from '../config.js';
import { axisAt } from './compute/axis.js';
import { colorAt, VIRIDIS } from './render/colormap.js';
import { SectionPlot, pixel } from './render/sectionPlot.js';

export class SectionView {
  /**
   * @param canvas
   * @param hooks { requestStartPoints(seed)       ask for CFG.SECTION_LINES_MAX start points; answer with setStartPoints()
   *                onStatus({ dots, fraction })   dots on screen; fraction done, or null when nothing is running
   *                onError(message)
   *                topInset()                     CSS pixels to keep free above the plot }
   */
  constructor(canvas, hooks) {
    this.hooks = hooks;
    this.plot = new SectionPlot(canvas, { dotPx: CFG.SECTION_DOT_PX, topInset: hooks.topInset });
    this.store = [];               // per line: { points: Float64Array (R, Z in turn), count, color }
    this.plot.setLines(this.store);

    this.active = false;
    this.field = null;             // { id, spec, name, info }
    this.settings = { phi: 0, lines: CFG.SECTION_LINES, turns: CFG.SECTION_TURNS };     // phi in degrees
    this.seed = CFG.SECTION_SEED;
    this.starts = null;            // { key, points: R, Z, radius per line, colors }
    this.asked = '';               // key of the start points that have been asked for
    this.workers = [];
    this.busy = new Set();         // workers that have not reached the current target
    this.job = 0;                  // number of the picture
    this.key = '';                 // what the picture shows: field, seed and plane
    this.fresh = false;            // a new picture has been asked for and its first dots have not arrived
    this.picture = null;           // what the picture on screen shows: { field, phi, seed }, or null if there is none
  }

  // ---- what to show ------------------------------------------------------------------------

  /**
   * A new field has been accepted.
   * @param name  name of the example, or null for an edited field
   * @param info  from Engine.setField()
   */
  setField(id, spec, name, info) {
    this.field = { id, spec, name, info };
    this._sync();
  }

  /** No field to show. */
  clear() {
    this.field = null;
    this.starts = null;
    this.key = '';
    this.fresh = false;
    this.picture = null;
    this._stop();
    for (const line of this.store) if (line) line.count = 0;
    this.plot.setMark(null);
    this.plot.invalidate();
    this._report();
  }

  /** Answer to hooks.requestStartPoints(). */
  setStartPoints(fieldId, seed, points) {
    const key = `${fieldId}/${seed}`;
    if (!this.field || key !== `${this.field.id}/${this.seed}`) return;        // overtaken
    const [lo, hi] = CFG.SECTION_COLOR_RANGE;
    const colors = new Uint32Array(points.length / 3);
    for (let i = 0; i < colors.length; i++) colors[i] = pixel(colorAt(lo + (hi - lo) * points[3 * i + 2], VIRIDIS));
    this.starts = { key, points, colors };
    this._sync();
  }

  /** @param settings any of { phi (degrees), lines, turns } */
  set(settings) {
    Object.assign(this.settings, settings);
    this._sync();
  }

  /** Other field lines: a new random set of start points. */
  newPoints() { this.setSeed(Math.floor(Math.random() * 2 ** 32)); }

  /** The start points drawn with this seed (an integer from 0 to 2^32 - 1). */
  setSeed(seed) {
    this.seed = seed >>> 0;
    this._sync();
  }

  setShowAxes(on) { this.plot.setShowAxes(on); }

  setActive(on) {
    if (on === this.active) return;
    this.active = on;
    if (on) { this.plot.resize(); this._sync(); } else { this._stop(); this._report(); }
  }

  /** The window or the page around the plot changed. */
  layout() { this.plot.resize(); }

  // ---- saving ------------------------------------------------------------------------------

  /** Crossings per line that are there now; the picture can be saved as it is at this moment. */
  counts() { return Int32Array.from(this.store, line => line?.count || 0); }

  /**
   * The picture as a canvas, `scale` image pixels per CSS pixel (see SectionPlot.exportImage()).
   * @param counts  from counts(): the picture as it was then
   */
  exportImage(scale, counts) { return this.plot.exportImage(scale, counts); }

  /** What the picture shows, for the text entries of a saved image; null if there is no picture. */
  describe(counts = this.counts()) {
    if (!this.picture) return null;
    const { shownLines, shownTurns } = this.plot;
    let dots = 0;
    for (let i = 0; i < shownLines; i++) dots += Math.min(counts[i] || 0, shownTurns);
    return {
      ...this.picture, lines: shownLines, turns: shownTurns, dots,
      range: this.plot.range, mark: this.plot.mark, axes: this.plot.showAxes,
    };
  }

  // ---- working towards it ------------------------------------------------------------------

  get lineCount() { return this.starts ? Math.min(this.settings.lines, this.starts.points.length / 3) : 0; }

  /** Bring start points and workers in line with the field and the settings. */
  _sync() {
    if (!this.active || !this.field) return;
    const { field, settings } = this;
    const startsKey = `${field.id}/${this.seed}`;

    // another field, other start points or another plane: a new picture. What the workers still
    // send for the old one is ignored from here on.
    const key = `${startsKey}/${settings.phi}`;
    if (key !== this.key) {
      this.key = key;
      this.job++;
      this.fresh = true;
      this._stop();
    }
    if (!this.starts || this.starts.key !== startsKey) {
      if (this.asked !== startsKey) { this.asked = startsKey; this.hooks.requestStartPoints(this.seed); }
      this._report();
      return;
    }

    const { info } = field;
    const workers = this._pool();
    for (const worker of workers) {
      if (worker.fieldId === field.id) continue;
      worker.fieldId = field.id;
      worker.postMessage({
        type: 'field', spec: field.spec,
        tracer: { rtol: CFG.SECTION_RTOL, atol: 1e-3 * CFG.SECTION_RTOL * info.axis.R, hmax: CFG.TRACE_HMAX, ...info.section.box },
      });
    }

    if (!this.fresh) this.plot.show(this.lineCount, settings.turns);

    const { points } = this.starts;
    workers.forEach((worker, k) => {
      const lines = [];
      for (let i = k; i < this.lineCount; i += workers.length) lines.push({ index: i, R: points[3 * i], Z: points[3 * i + 1] });
      worker.postMessage({ type: 'target', job: this.job, phi: settings.phi * Math.PI / 180, turns: settings.turns, lines });
      this.busy.add(worker);
    });
    this._report();
  }

  _pool() {
    if (!this.workers.length) {
      const count = Math.max(1, Math.min(CFG.SECTION_WORKERS, (navigator.hardwareConcurrency || 2) - 1));
      for (let k = 0; k < count; k++) {
        const worker = new Worker(new URL('./compute/sectionWorker.js', import.meta.url), { type: 'module' });
        worker.fieldId = 0;
        worker.onmessage = event => this._onMessage(worker, event.data);
        worker.onerror = event => this.hooks.onError(`Following the field lines failed: ${event.message || 'unknown error'}`);
        this.workers.push(worker);
      }
    }
    return this.workers;
  }

  _stop() {
    for (const worker of this.workers) worker.postMessage({ type: 'stop' });
    this.busy.clear();
  }

  _onMessage(worker, msg) {
    if (msg.type === 'error') { this.busy.delete(worker); this.hooks.onError(msg.message); this._report(); return; }
    if (msg.job !== this.job) return;                 // from an earlier picture
    if (msg.type === 'idle') { this.busy.delete(worker); this._report(); return; }

    if (this.fresh) this._begin();
    const capacity = 2 * CFG.SECTION_TURNS_MAX;
    let o = 0;
    msg.index.forEach((index, k) => {
      const from = msg.from[k], count = msg.count[k];
      const line = this.store[index] ||= { points: new Float64Array(capacity), count: 0, color: this.starts.colors[index] };
      line.points.set(msg.points.subarray(o, o + 2 * count), 2 * from);
      line.count = from + count;
      o += 2 * count;
      this.plot.add(index, from, count);
    });
    this._report();
  }

  /** The first dots of a new picture are here: take the old one away. */
  _begin() {
    this.fresh = false;
    this.picture = { field: this.field, phi: this.settings.phi, seed: this.seed };
    const { info } = this.field;
    this.store.forEach((line, i) => {
      if (!line) return;
      line.count = 0;
      line.color = this.starts.colors[i];
    });
    const mark = new Float64Array(2);
    axisAt(info.section.axis, this.settings.phi * Math.PI / 180, mark);
    this.plot.setFrame(info.section.frame);
    this.plot.setMark([mark[0], mark[1]]);
    this.plot.show(this.lineCount, this.settings.turns);
    this.plot.invalidate();
  }

  _report() {
    // the dots on screen; while a new picture has not started these are still the old ones
    const { shownLines, shownTurns } = this.plot;
    let dots = 0;
    for (let i = 0; i < shownLines; i++) dots += Math.min(this.store[i]?.count || 0, shownTurns);
    const working = this.active && this.field && (this.fresh || this.busy.size > 0);
    const total = this.lineCount * this.settings.turns;
    this.hooks.onStatus({ dots, fraction: working ? (this.fresh || !total ? 0 : dots / total) : null });
  }
}
