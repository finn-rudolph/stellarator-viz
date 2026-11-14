// Connects the control panel, the computation (in a Web Worker) and the 3D view.
//
//   panel  --field-->  worker: compile, find the axis, scan      --info-->     view + panel
//   panel  --psi---->  worker: surface or Poincare cloud at psi  --result-->   view + panel
//
// Display options (show field, cut-away) and the camera only touch the view.
//
// Optional URL parameters, handy for bookmarks:
//   ?preset=l2|l3|dommaschk|tokamak|islands   &coords=cyl|cart   &psi=0..1   &cut=degrees   &field=0

import { Scene } from './render/scene.js';
import { Panel } from './ui/panel.js';
import { PRESETS } from './presets.js';

const query = new URLSearchParams(location.search);
const viewMessage = document.getElementById('view-message');

function showViewMessage(text) {
  viewMessage.hidden = !text;
  viewMessage.textContent = text || '';
}

let scene;
try {
  scene = new Scene(document.getElementById('canvas'));
} catch (e) {
  showViewMessage(e.message);
  throw e;
}

const worker = new Worker(new URL('./compute/worker.js', import.meta.url), { type: 'module' });

let nextId = 1;
let fieldId = 0;            // id of the latest field request
let fieldReady = false;     // has the worker accepted that field?
let psiMax = 0;
let surfaceBusy = false;    // a surface request is on its way
let wantedFraction = null;  // psi (as a fraction of psiMax) asked for while busy

const panel = new Panel({
  onField(spec) {
    fieldId = nextId++;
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
      break;
    case 'surface':
      scene.setSurface(msg.result);
      panel.setSurface(msg.result);
      document.body.dataset.state = 'ready';
      flushWanted();
      break;
    case 'error':
      if (msg.request === 'field') {
        // the field itself was rejected: nothing valid to show
        panel.showFieldError(msg.message, msg.formula);
        panel.clearSurface();
        scene.clear();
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

// ---- start ---------------------------------------------------------------------------------

const presetId = PRESETS.some(p => p.id === query.get('preset')) ? query.get('preset') : PRESETS[0].id;
if (query.get('coords') === 'cart') panel.setCoords('cart');
panel.loadPreset(presetId);
const startPsi = parseFloat(query.get('psi'));
panel.setPsiFraction(Number.isFinite(startPsi) ? Math.min(Math.max(startPsi, 0), 1) : 0.55);
if (query.get('field') === '0') { panel.setShowField(false); scene.setShowField(false); }
const startCut = parseFloat(query.get('cut'));
if (startCut > 0) panel.setCutaway(Math.min(startCut, 350));
panel.apply();

// for the browser console
window.stellarator = { scene, panel, worker };
