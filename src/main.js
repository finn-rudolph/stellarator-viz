// Connects the control panel, the computation (in a Web Worker) and the two views.
//
//   panel  --field-->  worker: compile, find the axis, scan      --info-->     both views + panel
//   panel  --psi---->  worker: surface or Poincare cloud at psi  --result-->   3D view + panel
//
// The 2D view (Poincare section) asks the worker for its start points and has the field lines
// followed by workers of its own (see sectionView.js). Display options and the camera only touch
// the 3D view; the plane, the number of field lines and of turns only the 2D view.
//
// Optional URL parameters, handy for bookmarks:
//   ?preset=l2|l3|dommaschk|tokamak|islands|closed|sheared   &coords=cyl|cart   &psi=0..1   &cut=degrees   &field=0
//   &view=2d   &phi=degrees   &lines=number   &turns=number

import { SECTION_LINES_MAX } from '../config.js';
import { Scene } from './render/scene.js';
import { SectionView } from './sectionView.js';
import { Panel } from './ui/panel.js';
import { PRESETS } from './presets.js';

const query = new URLSearchParams(location.search);
const $ = id => document.getElementById(id);
const viewMessage = $('view-message');

function showViewMessage(text) {
  viewMessage.hidden = !text;
  viewMessage.textContent = text || '';
}

let scene;
try {
  scene = new Scene($('canvas'));
} catch (e) {
  showViewMessage(e.message);
  throw e;
}

const worker = new Worker(new URL('./compute/worker.js', import.meta.url), { type: 'module' });

let nextId = 1;
let fieldId = 0;            // id of the latest field request
let fieldSpec = null;       // and what was asked for
let fieldReady = false;     // has the worker accepted that field?
let psiMax = 0;
let surfaceBusy = false;    // a surface request is on its way
let wantedFraction = null;  // psi (as a fraction of psiMax) asked for while busy
let view = '3d';            // '3d' | '2d'

const panel = new Panel({
  onField(spec) {
    fieldId = nextId++;
    fieldSpec = spec;
    fieldReady = false;
    wantedFraction = null;
    panel.setStatus('Finding the magnetic axis…', true);
    panel.setProgress(0.02);
    document.body.dataset.state = 'busy';
    worker.postMessage({ type: 'field', id: fieldId, spec });
  },
  onPsi(fraction) { requestSurface(fraction); },
  onShowField(on) { scene.setShowField(on); },
  onCutaway(degrees) { scene.setCutaway(degrees); },
  onSection(settings) { section.set(settings); showSubtitle(); },
  onNewPoints() { section.newPoints(); },
});

const section = new SectionView($('section'), {
  requestStartPoints(seed) {
    worker.postMessage({ type: 'startPoints', id: fieldId, count: SECTION_LINES_MAX, seed });
  },
  onStatus(status) {
    panel.setSectionStatus(status);
    if (fieldReady) panel.setProgress(status.fraction);          // the bar belongs to the field while that is computed
    document.body.dataset.section = status.fraction === null ? 'ready' : 'busy';
  },
  onError(message) { panel.showFieldError(message); },
  // the plot starts below the title and the view switch
  topInset() {
    const top = $('view').getBoundingClientRect().top;
    const bottom = selector => document.querySelector(selector).getBoundingClientRect().bottom - top;
    return Math.max(bottom('.title'), bottom('.view-switch')) + 18;
  },
});

/** Ask for the surface at a fraction of the largest psi; only the latest request is kept while busy. */
function requestSurface(fraction) {
  if (!fieldReady) return;
  if (surfaceBusy) { wantedFraction = fraction; return; }
  surfaceBusy = true;
  worker.postMessage({ type: 'surface', id: fieldId, psi: fraction * psiMax });
}

worker.onmessage = event => {
  const msg = event.data;
  if (msg.type === 'surface' || (msg.type === 'error' && msg.request === 'surface')) surfaceBusy = false;
  if (msg.id !== fieldId) return;                 // answer to an outdated request
  switch (msg.type) {
    case 'progress':
      panel.setStatus(`${msg.stage}…`, true);
      panel.setProgress(0.05 + 0.95 * msg.fraction);
      break;
    case 'field':
      fieldReady = true;
      psiMax = msg.info.psiMax;
      scene.setField(msg.info);
      panel.setFieldInfo(msg.info);
      showViewMessage('');
      panel.setPsiFraction(panel.psiFraction);
      surfaceBusy = false;
      requestSurface(panel.psiFraction);
      section.setField(fieldId, fieldSpec, msg.info);
      break;
    case 'surface':
      scene.setSurface(msg.result);
      panel.setSurface(msg.result);
      document.body.dataset.state = 'ready';
      flushWanted();
      break;
    case 'startPoints':
      section.setStartPoints(msg.id, msg.seed, msg.points);
      break;
    case 'error':
      if (msg.request === 'field') {
        // the field itself was rejected: nothing valid to show
        panel.showFieldError(msg.message, msg.formula);
        panel.clearSurface();
        scene.clear();
        section.clear();
        showViewMessage('No field to show. See the message in the panel.');
      } else {
        panel.showFieldError(msg.message);
        flushWanted();
      }
      document.body.dataset.state = 'error';
      break;
  }
};

worker.onerror = event => {
  panel.showFieldError(`The computation failed: ${event.message || 'unknown error'}`);
  document.body.dataset.state = 'error';
};

function flushWanted() {
  if (wantedFraction === null) return;
  const f = wantedFraction;
  wantedFraction = null;
  requestSurface(f);
}

// ---- the two views -------------------------------------------------------------------------

const HINT = {
  '3d': 'Drag to rotate · scroll to zoom · double-click to reset the view',
  '2d': 'Drag to move · scroll to zoom · double-click to reset the view',
};

function showSubtitle() {
  $('subtitle-view').textContent = view === '2d' ? ` · Poincaré section at φ = ${panel.section.phi}°` : '';
}

function setView(next) {
  view = next;
  const flat = view === '2d';
  $('canvas').hidden = flat;
  $('section').hidden = !flat;
  $('view-3d').setAttribute('aria-pressed', String(!flat));
  $('view-2d').setAttribute('aria-pressed', String(flat));
  $('hint').textContent = HINT[view];
  document.body.dataset.view = view;
  panel.setView(view);
  showSubtitle();
  scene.setActive(!flat);
  section.setActive(flat);
}

$('view-3d').addEventListener('click', () => setView('3d'));
$('view-2d').addEventListener('click', () => setView('2d'));
// the title wraps or the switch moves below it in narrow windows: the plot follows
window.addEventListener('resize', () => section.layout());

// ---- start ---------------------------------------------------------------------------------

const presetId = PRESETS.some(p => p.id === query.get('preset')) ? query.get('preset') : PRESETS[0].id;
if (query.get('coords') === 'cart') panel.setCoords('cart');
panel.loadPreset(presetId);
const startPsi = parseFloat(query.get('psi'));
panel.setPsiFraction(Number.isFinite(startPsi) ? Math.min(Math.max(startPsi, 0), 1) : 0.55);
if (query.get('field') === '0') { panel.setShowField(false); scene.setShowField(false); }
const startCut = parseFloat(query.get('cut'));
if (startCut > 0) panel.setCutaway(Math.min(startCut, 350));
panel.setSection({
  phi: parseFloat(query.get('phi')), lines: parseFloat(query.get('lines')), turns: parseFloat(query.get('turns')),
});
section.set(panel.section);
setView(query.get('view') === '2d' ? '2d' : '3d');
panel.apply();

// for the browser console
window.stellarator = { scene, section, panel, worker };
