// Web Worker: runs the computation off the main thread.
//
// Messages in:
//   { type: 'field', id, spec }      compile a field, find its axis, scan for flux surfaces
//   { type: 'surface', id, psi }     the surface (or Poincare cloud) for one value of psi
//   { type: 'startPoints', id, count, seed, psiMax }
//                                    random field lines for the Poincare section, psi up to psiMax
//                                    times that of the last closed surface
// Messages out (all carry the id of the request they answer):
//   { type: 'progress', id, fraction, stage }
//   { type: 'field', id, info }      or { type: 'error', request: 'field', id, message, formula }
//   { type: 'surface', id, result }  or { type: 'error', request: 'surface', id, message }
//   { type: 'startPoints', id, seed, psiMax, points, scale }
//                                    scale: size of the region of the points, in sizes of the last
//                                    closed surface; or { type: 'error', request: 'startPoints', id, message }
//
// A newer 'field' request cancels the one that is running: the scan checks between start points.

import { Engine } from './engine.js';

const engine = new Engine();
let latestField = 0;

// Let pending messages in between two chunks of work.
const pause = () => new Promise(resolve => setTimeout(resolve, 0));

async function setField(msg) {
  latestField = msg.id;
  try {
    const info = await engine.setField(msg.spec, {
      pause,
      cancelled: () => latestField !== msg.id,
      progress: (fraction, stage) => postMessage({ type: 'progress', id: msg.id, fraction, stage }),
    });
    if (!info || latestField !== msg.id) return;          // superseded
    postMessage({ type: 'field', id: msg.id, info });
  } catch (e) {
    if (latestField !== msg.id) return;
    postMessage({ type: 'error', request: 'field', id: msg.id, message: e.message || String(e), formula: e.formula ?? null });
  }
}

function surface(msg) {
  try {
    const result = engine.surfaceAt(msg.psi);
    const transfer = [];
    if (result.kind === 'surface') {
      const m = result.mesh;
      transfer.push(m.positions.buffer, m.normals.buffer, m.bmag.buffer, m.lines.positions.buffer, m.lines.tau.buffer);
    } else {
      // the cloud arrays may be views of larger buffers: send exact copies
      result.cloud.positions = result.cloud.positions.slice();
      result.cloud.bmag = result.cloud.bmag.slice();
      transfer.push(result.cloud.positions.buffer, result.cloud.bmag.buffer);
    }
    postMessage({ type: 'surface', id: msg.id, result }, transfer);
  } catch (e) {
    postMessage({ type: 'error', request: 'surface', id: msg.id, message: e.message || String(e), formula: null });
  }
}

function startPoints(msg) {
  try {
    const points = engine.startPoints(msg.count, msg.seed, msg.psiMax);
    const scale = engine.regionScale(msg.psiMax);
    postMessage({ type: 'startPoints', id: msg.id, seed: msg.seed, psiMax: msg.psiMax, points, scale }, [points.buffer]);
  } catch (e) {
    postMessage({ type: 'error', request: 'startPoints', id: msg.id, message: e.message || String(e), formula: null });
  }
}

const HANDLERS = { field: setField, surface, startPoints };

// Requests are handled strictly one after the other, except that a 'field' request is noticed
// by a running scan (through latestField) so that the scan stops early.
let queue = Promise.resolve();
self.onmessage = event => {
  const msg = event.data;
  if (msg.type === 'field') latestField = msg.id;
  queue = queue.then(() => HANDLERS[msg.type]?.(msg));
};
