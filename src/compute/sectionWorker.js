// Web Worker that follows field lines for the Poincare section. Several of these run side by
// side, each with its own share of the lines.
//
// Messages in:
//   { type: 'field', spec, tracer }     the field (formulas and parameters as the panel holds them)
//                                       and the options of the integrator
//   { type: 'target', job, phi, turns, lines }
//                                       what to work towards: the plane phi (rad), the number of
//                                       crossings per line, and this worker's lines as
//                                       [{ index, R, Z }] (start points in the plane phi = 0).
//                                       The same job again, with more turns or more lines, continues
//                                       where the lines are; another job starts afresh.
//   { type: 'stop' }                    stop working (a later target with the same job continues)
// Messages out:
//   { type: 'points', job, index, from, count, points, lost }
//                                       new crossings. Entry k says: line index[k] has count[k] new
//                                       crossings, the first being its from[k]-th. Their R, Z pairs
//                                       follow each other in `points`. `lost` lists the lines that
//                                       have left the region where they can be followed since the
//                                       last message: they get no more crossings.
//   { type: 'idle', job }               the target has been reached
//   { type: 'error', message }
//
// The lines advance together, a few crossings each at first and then more, so that the picture is
// complete but sparse early on and fills in evenly.

import { buildField } from '../field/field.js';
import { SectionLines } from './section.js';

const SLICE_MS = 25;                 // work for this long, then report and look for new messages
const FIRST = 4, LONGEST = 64;       // crossings per line in the first round, and at most in later ones

let field = null, options = null;
let lines = null, job = null;
let target = null;                   // { job, turns, indices }
let working = false;

// Let pending messages in. A message to ourselves instead of a timer, because repeated timers
// are slowed down to one every 4 ms.
const channel = new MessageChannel();
let resume = null;
channel.port1.onmessage = () => { const go = resume; resume = null; if (go) go(); };
const pause = () => new Promise(resolve => { resume = resolve; channel.port2.postMessage(0); });
const fail = e => postMessage({ type: 'error', message: e.message || String(e) });

self.onmessage = event => {
  const msg = event.data;
  try {
    if (msg.type === 'field') {
      field = buildField(msg.spec); options = msg.tracer;
      lines = null; job = null; target = null;
    } else if (msg.type === 'stop') {
      target = null;
    } else if (msg.type === 'target' && field) {
      if (msg.job !== job) { job = msg.job; lines = new SectionLines(field.B, options, msg.phi); }
      for (const l of msg.lines) lines.add(l.index, l.R, l.Z);
      target = { job, turns: msg.turns, indices: msg.lines.map(l => l.index) };
      work();
    }
  } catch (e) { fail(e); }
};

async function work() {
  if (working) return;
  working = true;
  try {
    let seen = null, goal = 0, step = 0;
    while (target) {
      if (target !== seen) { seen = target; goal = step = FIRST; }      // a new target: quick first round again
      const { turns, indices } = seen;
      const limit = Math.min(goal, turns);

      // bring the lines up to `limit` crossings, as many lines as fit into one slice
      const started = performance.now();
      const index = [], from = [], count = [], parts = [], lost = [];
      let total = 0, roundDone = true;
      for (const i of indices) {
        if (lines.lost(i) || lines.done(i) >= limit) continue;
        if (index.length && performance.now() - started > SLICE_MS) { roundDone = false; break; }
        const first = lines.done(i);
        const out = new Float64Array(2 * (limit - first));
        const n = lines.advance(i, limit, out);
        if (n) { index.push(i); from.push(first); count.push(n); parts.push(out.subarray(0, 2 * n)); total += n; }
        if (lines.lost(i)) lost.push(i);
      }
      if (total || lost.length) {
        const points = new Float64Array(2 * total);
        let o = 0;
        for (const part of parts) { points.set(part, o); o += part.length; }
        postMessage({ type: 'points', job: seen.job, index, from, count, points, lost }, [points.buffer]);
      }
      if (roundDone) {
        if (limit >= turns) { postMessage({ type: 'idle', job: seen.job }); break; }
        step = Math.min(2 * step, LONGEST);
        goal += step;
      }
      if (total) await pause();            // nothing done (all lines were there already): next round at once
    }
  } catch (e) {
    fail(e);
  } finally {
    working = false;
  }
}
