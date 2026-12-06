// The control panel on the right: field input and parameters, and below them the controls of the
// view that is shown: psi slider and display options for the 3D view, plane, psi_max, number of
// field lines, turns and display options for the Poincare section. At the bottom, for both views:
// save as PNG.
//
// The panel owns what the user has typed. Each coordinate system and each input mode keeps its
// own formulas, so switching back and forth loses nothing.

import {
  CUTAWAY_DEFAULT_DEG, EXPORT_SCALE, SECTION_LINES, SECTION_LINES_MAX, SECTION_PSI_LIMIT, SECTION_SNAP, SECTION_TURNS,
  SECTION_TURNS_MAX,
} from '../../config.js';
import { analyze, COORDS, MODES } from '../field/field.js';
import { PRESETS } from '../presets.js';
import { setupColorbar, setupSectionLegend, updateColorbar } from './colorbar.js';

const $ = id => document.getElementById(id);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

const SYMBOL = { B: 'B', A: 'A' };
const SUBSCRIPT = { cyl: ['R', 'φ', 'Z'], cart: ['x', 'y', 'z'] };

function formulaLabel(mode, coords, i) {
  if (mode === 'phi') return '<i>Φ</i> =';
  return `<i>${SYMBOL[mode]}</i><sub><i>${SUBSCRIPT[coords][i]}</i></sub> =`;
}

// ---- number formatting -------------------------------------------------------------------

const SUPERSCRIPT = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };

/** A flux in weber with four significant digits. */
export function formatFlux(value) {
  if (!Number.isFinite(value)) return '–';
  if (value === 0) return '0 Wb';
  const a = Math.abs(value);
  if (a >= 1e-3 && a < 1e4) return `${Number(value.toPrecision(4))} Wb`;
  const exponent = Math.floor(Math.log10(a));
  const mantissa = (value / 10 ** exponent).toFixed(3);
  return `${mantissa} × 10${String(exponent).split('').map(c => SUPERSCRIPT[c]).join('')} Wb`;
}

const trim = (value, digits) => Number(value.toPrecision(digits)).toString();

/** The fraction p/q with q <= maxQ closest to x (continued fractions), or null if none is within tol. */
function nearbyFraction(x, maxQ = 60, tol = 2e-4) {
  let p0 = 0, q0 = 1, p1 = 1, q1 = 0, y = Math.abs(x);
  for (let i = 0; i < 20; i++) {
    const a = Math.floor(y);
    const p2 = a * p1 + p0, q2 = a * q1 + q0;
    if (q2 > maxQ) break;
    p0 = p1; q0 = q1; p1 = p2; q1 = q2;
    if (Math.abs(Math.abs(x) - p1 / q1) < tol) return { p: x < 0 ? -p1 : p1, q: q1 };
    const f = y - a;
    if (f < 1e-12) break;
    y = 1 / f;
  }
  return null;
}

function setFill(input) {
  const min = +input.min, max = +input.max;
  input.style.setProperty('--fill', `${max > min ? 100 * (input.value - min) / (max - min) : 0}%`);
}

// ---- the panel ---------------------------------------------------------------------------

export class Panel {
  /**
   * @param handlers { onField(spec), onPsi(fraction), onShowField(on), onCutaway(degrees),
   *                   onSection({ phi (degrees), lines, turns, psiMax }), onNewPoints(), onShowAxes(on), onExport() }
   *                 psiMax is a multiple of the psi of the last closed surface
   */
  constructor(handlers) {
    this.handlers = handlers;
    this.coords = 'cyl';
    this.mode = 'phi';
    this.formulas = {};
    this.definitions = {};   // auxiliary definitions used by the formulas, as typed
    for (const c of Object.keys(COORDS)) {
      this.formulas[c] = {};
      this.definitions[c] = {};
      for (const [m, n] of Object.entries(MODES)) {
        this.formulas[c][m] = Array(n).fill('');
        this.definitions[c][m] = '';
      }
    }
    this.params = {};        // name -> value
    this.paramMeta = {};     // name -> { min, max, step }
    this.paramNames = [];    // parameters used by the formulas on screen
    this.preset = null;
    this.psiMax = 0;
    this.wantedStartPsi = 1;     // psi_max of the Poincare section as last chosen; a field may allow less

    this._buildStatic();
  }

  _buildStatic() {
    const presetSelect = $('preset');
    for (const p of PRESETS) presetSelect.append(el('option', { value: p.id, textContent: p.name }));
    presetSelect.append(el('option', { value: 'custom', textContent: 'Custom field', hidden: true }));
    presetSelect.addEventListener('change', () => { this.loadPreset(presetSelect.value); this.apply(); });

    $('coords').addEventListener('change', e => {
      this.coords = e.target.value;
      this._renderFormulas();
      this.apply();
    });
    $('mode').addEventListener('change', e => {
      this.mode = e.target.value;
      this._markCustom();
      this._renderFormulas();
      if (this.formulas[this.coords][this.mode].some(f => f.trim())) this.apply();
      else this._setDirty(true);
    });
    $('apply').addEventListener('click', () => this.apply());
    for (const id of ['axis-r', 'axis-z', 'limit']) {
      $(id).addEventListener('change', () => this.apply());
    }

    const psi = $('psi');
    psi.addEventListener('input', () => {
      setFill(psi);
      $('psi-value').textContent = formatFlux(psi.value * this.psiMax);
      this.handlers.onPsi(+psi.value);
    });
    setFill(psi);

    $('show-field').addEventListener('change', e => this.handlers.onShowField(e.target.checked));

    const cutSwitch = $('cutaway'), cutAngle = $('cut-angle');
    cutAngle.value = CUTAWAY_DEFAULT_DEG;
    const cutChanged = () => {
      cutAngle.hidden = !cutSwitch.checked;
      setFill(cutAngle);
      $('cut-value').textContent = cutSwitch.checked ? `${cutAngle.value}°` : '';
      this.handlers.onCutaway(cutSwitch.checked ? +cutAngle.value : 0);
    };
    cutSwitch.addEventListener('change', cutChanged);
    cutAngle.addEventListener('input', cutChanged);
    setFill(cutAngle);

    setupColorbar($('colorbar-gradient'));

    // Poincare section
    $('lines').max = SECTION_LINES_MAX;
    $('turns').max = SECTION_TURNS_MAX;
    for (const id of ['phi', 'lines', 'turns']) {
      $(id).addEventListener('input', () => { this._showSection(); this.handlers.onSection(this.section); });
    }
    // psi_max snaps to the last closed surface (1) when it is dragged close to it; the arrow keys step past it
    const startPsi = $('start-psi');
    let dragging = false;
    startPsi.addEventListener('pointerdown', () => { dragging = true; });
    for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { dragging = false; });
    startPsi.addEventListener('input', () => {
      if (dragging && Math.abs(startPsi.value - 1) < SECTION_SNAP * (startPsi.max - startPsi.min)) startPsi.value = 1;
      this.wantedStartPsi = +startPsi.value;
      this._showSection();
      this.handlers.onSection(this.section);
    });
    $('new-points').addEventListener('click', () => this.handlers.onNewPoints());
    $('show-axes').addEventListener('change', e => this.handlers.onShowAxes(e.target.checked));
    this._setStartPsiLimit(SECTION_PSI_LIMIT);
    this.setSection({ phi: 0, lines: SECTION_LINES, turns: SECTION_TURNS, psiMax: 1 });

    // export
    $('export').addEventListener('click', () => this.handlers.onExport());
    $('export-note').textContent = `Transparent background, ${EXPORT_SCALE} times the size on screen. ` +
      'The settings of the picture are stored in the file.';
  }

  // ---- field input -----------------------------------------------------------------------

  /** Fill the formula fields, parameters and advanced settings from a built-in example. */
  loadPreset(id) {
    const preset = PRESETS.find(p => p.id === id);
    if (!preset) return;
    this.preset = preset;
    this.mode = preset.mode;
    for (const c of Object.keys(COORDS)) {
      this.formulas[c][preset.mode] = preset.formulas[c].slice();
      this.definitions[c][preset.mode] = preset.definitions?.[c] || '';
    }
    for (const [name, p] of Object.entries(preset.params)) {
      this.params[name] = p.value;
      this.paramMeta[name] = { min: p.min, max: p.max, step: p.step };
    }
    $('preset').value = id;
    $('preset-note').textContent = preset.note;
    $('mode').value = this.mode;
    $('coords').value = this.coords;
    $('axis-r').value = preset.axisGuess[0];
    $('axis-z').value = preset.axisGuess[1];
    $('limit').value = preset.limit || '';
    $('subtitle').textContent = preset.name;
    this.paramNames = [];          // rebuild the sliders: same names can come with new values
    $('params').replaceChildren();
    this._renderFormulas();
  }

  setCoords(coords) {
    if (!COORDS[coords]) return;
    this.coords = coords;
    $('coords').value = coords;
    this._renderFormulas();
  }

  _markCustom() {
    if (!this.preset) return;
    this.preset = null;
    $('preset').value = 'custom';
    $('preset-note').textContent = 'Edited field. Choose an example to start over.';
    $('subtitle').textContent = 'Custom field';
  }

  _renderFormulas() {
    const box = $('formulas');
    box.replaceChildren();
    const list = this.formulas[this.coords][this.mode];
    this.formulaNodes = list.map((text, i) => {
      const area = el('textarea', { value: text, rows: 1, spellcheck: false, autocapitalize: 'off' });
      area.setAttribute('aria-label', `Formula ${i + 1}`);
      const error = el('p', { class: 'formula-error', hidden: true });
      const node = el('div', { class: 'formula' },
        el('div', { class: 'formula-box' },
          el('span', { class: 'formula-label', html: formulaLabel(this.mode, this.coords, i) }), area),
        error);
      area.addEventListener('input', () => {
        list[i] = area.value;
        this._markCustom();
        this._setDirty(true);
        this._validate();
      });
      area.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.apply(); }
      });
      box.append(node);
      return { node, area, error };
    });

    // auxiliary definitions, shared by the formulas above
    {
      const area = el('textarea', {
        value: this.definitions[this.coords][this.mode], rows: 1, spellcheck: false, autocapitalize: 'off',
        placeholder: 'name = formula, one per line (optional)',
      });
      area.setAttribute('aria-label', 'Definitions used in the formulas');
      const error = el('p', { class: 'formula-error', hidden: true });
      const node = el('div', { class: 'formula' },
        el('div', { class: 'formula-box' }, el('span', { class: 'formula-label plain', textContent: 'with' }), area),
        error);
      area.addEventListener('input', () => {
        this.definitions[this.coords][this.mode] = area.value;
        this._markCustom();
        this._setDirty(true);
        this._validate();
      });
      // Enter starts the next definition here
      area.addEventListener('keydown', e => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.apply(); }
      });
      box.append(node);
      this.definitionsNode = { node, area, error };
    }

    const vars = COORDS[this.coords].vars.join(', ');
    const relation = { B: '', phi: '<i>B</i> = ∇<i>Φ</i>. ', A: '<i>B</i> = ∇ × <i>A</i>. ' }[this.mode];
    $('formula-help').innerHTML =
      `${relation}In terms of <code>${vars}</code>; any other name becomes a parameter, unless it is ` +
      'defined under “with”. Functions: <code>sin cos tan asin acos atan atan2 sinh cosh tanh exp log sqrt ' +
      'abs besselI dommD dommN</code>, constant <code>pi</code>. Enter applies (Ctrl+Enter in the definitions).';
    this._validate();
  }

  /** Check the syntax of the formulas on screen; update error messages and parameter sliders. */
  _validate() {
    const spec = this._spec();
    const { params, errors, definitions } = analyze(spec);
    errors.forEach((message, i) => {
      const f = this.formulaNodes[i];
      const empty = !spec.formulas[i].trim();
      f.node.classList.toggle('invalid', !!message && !empty);
      f.error.hidden = !message || empty;
      f.error.textContent = message || '';
    });
    const d = this.definitionsNode;
    d.node.classList.toggle('invalid', !!definitions);
    d.error.hidden = !definitions;
    d.error.textContent = definitions || '';
    this._renderParams(params);
    return errors.every(e => !e) && !definitions;
  }

  _renderParams(names) {
    if (names.join('\n') === this.paramNames.join('\n') && $('params').childElementCount === names.length) return;
    this.paramNames = names;
    const box = $('params');
    box.replaceChildren();
    for (const name of names) {
      if (!(name in this.params)) this.params[name] = 1;
      const value = this.params[name];
      const meta = this.paramMeta[name] ||= { min: Math.min(0, 2 * value), max: Math.max(2, 2 * value), step: 0.01 };
      meta.min = Math.min(meta.min, value); meta.max = Math.max(meta.max, value);

      const slider = el('input', { type: 'range', min: meta.min, max: meta.max, step: meta.step, value });
      slider.setAttribute('aria-label', name);
      const number = el('input', { type: 'number', step: 'any', value: trim(value, 6) });
      number.setAttribute('aria-label', `${name} value`);
      setFill(slider);
      slider.addEventListener('input', () => {
        this.params[name] = +slider.value;
        number.value = trim(+slider.value, 6);
        setFill(slider);
        this._setDirty(true);
      });
      slider.addEventListener('change', () => this.apply());
      number.addEventListener('change', () => {
        const v = parseFloat(number.value);
        if (!Number.isFinite(v)) { number.value = trim(this.params[name], 6); return; }
        this.params[name] = v;
        meta.min = Math.min(meta.min, v); meta.max = Math.max(meta.max, v);
        slider.min = meta.min; slider.max = meta.max; slider.value = v;
        setFill(slider);
        this.apply();
      });
      box.append(el('div', { class: 'param' }, el('span', { class: 'param-name', textContent: name, title: name }), slider, number));
    }
  }

  _spec() {
    const params = {};
    for (const name of this.paramNames) params[name] = this.params[name];
    // the advanced settings may refer to parameters that the formulas no longer use
    return {
      coords: this.coords, mode: this.mode,
      formulas: this.formulas[this.coords][this.mode].slice(),
      definitions: this.definitions[this.coords][this.mode],
      params: { ...this.params, ...params },
      axisGuess: [$('axis-r').value.trim() || '1', $('axis-z').value.trim() || '0'],
      limit: $('limit').value.trim(),
    };
  }

  _setDirty(dirty) { $('apply').classList.toggle('pending', dirty); }

  /** Send the field to the computation if its formulas parse. */
  apply() {
    $('field-error').hidden = true;
    if (!this._validate()) {
      this._setDirty(true);
      this.setStatus('');
      const empty = this.formulas[this.coords][this.mode].every(f => !f.trim());
      if (empty) this.showFieldError('Enter the field, or choose an example.');
      return false;
    }
    this._setDirty(false);
    this.handlers.onField(this._spec());
    return true;
  }

  // ---- feedback from the computation -------------------------------------------------------

  setStatus(text, busy = false) {
    const status = $('field-status');
    status.textContent = text;
    status.classList.toggle('busy', busy);
  }

  setProgress(fraction) {
    $('progress').hidden = fraction === null;
    if (fraction !== null) $('progress-bar').style.width = `${Math.round(100 * fraction)}%`;
  }

  /** @param formulaIndex number of the formula the message is about, 'definitions', or null for the field as a whole */
  showFieldError(message, formulaIndex = null) {
    this.setStatus('');
    this.setProgress(null);
    const f = formulaIndex === 'definitions' ? this.definitionsNode : this.formulaNodes[formulaIndex];
    if (f) {
      f.node.classList.add('invalid');
      f.error.hidden = false;
      f.error.textContent = message;
      return;
    }
    const box = $('field-error');
    box.textContent = message;
    box.hidden = false;
  }

  /** A field has been accepted: info from Engine.setField(). */
  setFieldInfo(info) {
    this.psiMax = info.psiMax;
    this.setStatus('');
    this.setProgress(null);
    $('psi').disabled = false;
    $('psi-max').textContent = `last closed surface · ${formatFlux(info.psiMax)}`;
    this._setStartPsiLimit(info.section.psiLimit);
    this._showSection();
    const metres = v => (Math.abs(v) < 5e-5 ? 0 : v).toFixed(4);        // no "-0.0000"
    $('field-info').textContent =
      `Magnetic axis at R = ${metres(info.axis.R)} m, Z = ${metres(info.axis.Z)} m. ` +
      `Closed flux surfaces out to about ${trim(info.minorRadius, 3)} m from it.`;
    if (info.warnings.length) {
      const box = $('field-error');
      box.textContent = info.warnings.join(' ');
      box.hidden = false;
    }
    updateColorbar(info.bRange);
  }

  get psiFraction() { return +$('psi').value; }

  setPsiFraction(f) {
    const psi = $('psi');
    psi.value = f;
    setFill(psi);
    $('psi-value').textContent = formatFlux(f * this.psiMax);
  }

  /** What is on screen now: result of Engine.surfaceAt(). */
  setSurface(result) {
    $('psi-value').textContent = formatFlux(result.psi);
    const iota = result.iota;
    const known = Number.isFinite(iota);
    const approx = result.kind === 'cloud' ? '≈ ' : '';
    $('iota-value').textContent = known ? approx + iota.toFixed(4) : '–';
    $('q-value').textContent = known && Math.abs(iota) > 1e-6 ? approx + trim(1 / iota, 4) : '–';
    const note = $('surface-note');
    note.className = `chip ${result.kind}`;
    const shown = ' Shown instead: points on one field line (a Poincaré cloud).';
    const fraction = known ? nearbyFraction(iota) : null;
    if (result.kind === 'surface') {
      note.textContent = result.closedLines
        ? 'Surface of constant pressure. Its field lines close on themselves after one turn.'
        : 'Flux surface';
    } else if (result.reason === 'lost') {
      note.textContent = 'The field line from here leaves the confinement region.' + shown;
    } else if (fraction && fraction.q > 1) {
      note.textContent = `No flux surface to show: at ι = ${fraction.p}/${fraction.q} field lines close on ` +
        'themselves or form an island chain, so one line does not cover a surface.' + shown;
    } else if (fraction) {
      note.textContent = `No flux surface to show: with ι = ${fraction.p} a field line closes on itself ` +
        'after one turn.' + shown;
    } else if (result.reason === 'unfilled') {
      note.textContent = 'This field line has not covered its surface yet: ι is very close to a rational number.' + shown;
    } else {
      note.textContent = 'No flux surface here: a chaotic region or a thin island chain.' + shown;
    }
  }

  clearSurface() {
    $('psi').disabled = true;
    for (const id of ['psi-value', 'iota-value', 'q-value']) $(id).textContent = '–';
    $('surface-note').className = 'chip';
    $('surface-note').textContent = '';
    $('field-info').textContent = '';
  }

  // ---- which view ------------------------------------------------------------------------

  /** Show the controls of the 3D view ('3d') or of the Poincare section ('2d'). */
  setView(view) {
    $('surface-section').hidden = $('display-section').hidden = view !== '3d';
    $('section-controls').hidden = $('section-display').hidden = view !== '2d';
  }

  // ---- Poincare section ------------------------------------------------------------------

  get section() {
    return { phi: +$('phi').value, lines: +$('lines').value, turns: +$('turns').value, psiMax: +$('start-psi').value };
  }

  /**
   * @param values any of { phi (degrees), lines, turns, psiMax (multiple of the psi of the last closed
   *               surface) }; out-of-range values go to the nearest allowed one
   */
  setSection(values) {
    const ids = { phi: 'phi', lines: 'lines', turns: 'turns', psiMax: 'start-psi' };
    for (const [key, value] of Object.entries(values)) {
      if (!Number.isFinite(value) || !ids[key]) continue;
      $(ids[key]).value = value;
      if (key === 'psiMax') this.wantedStartPsi = value;
    }
    this._showSection();
  }

  /**
   * psi_max goes up to `limit` times the psi of the last closed surface for this field (less than
   * SECTION_PSI_LIMIT if more would leave the region where field lines can be followed). The slider
   * keeps the value last chosen, if the field allows it.
   */
  _setStartPsiLimit(limit) {
    const slider = $('start-psi');
    slider.max = limit;
    slider.value = Math.min(this.wantedStartPsi, limit);
    // the mark of the last closed surface, on the slider and on the colour bar of the field lines
    const place = (block, at) => {
      block.style.setProperty('--at', at);
      block.querySelector('.mark-label').classList.toggle('end', at > 0.8);
    };
    place(slider.closest('.slider-block'), (1 - slider.min) / (limit - slider.min));
    place($('section-gradient').closest('.colorbar'), 1 / limit);
    setupSectionLegend($('section-gradient'), limit);
  }

  _showSection() {
    for (const id of ['phi', 'start-psi', 'lines', 'turns']) setFill($(id));
    $('phi-value').textContent = `${$('phi').value}°`;
    $('start-psi-value').textContent = this.psiMax ? formatFlux($('start-psi').value * this.psiMax) : '–';
    $('lines-value').textContent = $('lines').value;
    $('turns-value').textContent = $('turns').value;
  }

  /**
   * @param status { dots, escaped: lines that left the region where they can be followed,
   *                 fraction: part of the work that is done, or null if nothing is running }
   */
  setSectionStatus({ dots, escaped, fraction }) {
    const status = $('section-status');
    status.textContent = `${dots.toLocaleString('en-US').replace(/,/g, '\u202f')} dots` +
      (escaped ? ` · ${escaped} line${escaped === 1 ? '' : 's'} escaped` : '');
    status.classList.toggle('busy', fraction !== null);
  }

  // ---- display options -------------------------------------------------------------------

  setShowField(on) { $('show-field').checked = on; }

  setCutaway(degrees) {
    $('cutaway').checked = degrees > 0;
    if (degrees > 0) $('cut-angle').value = degrees;
    $('cutaway').dispatchEvent(new Event('change'));
  }

  setShowAxes(on) { $('show-axes').checked = on; }

  // ---- export ----------------------------------------------------------------------------

  setExportEnabled(on) { $('export').disabled = !on; }

  /** @param state '' | 'busy' (spinner) | 'failed' (in the colour of errors) */
  setExportStatus(text, state = '') {
    const status = $('export-status');
    status.textContent = text;
    status.classList.toggle('busy', state === 'busy');
    status.classList.toggle('failed', state === 'failed');
  }
}
