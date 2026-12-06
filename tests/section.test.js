// The Poincare section: start points and crossings.  Run with:  node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import * as CFG from '../config.js';
import { Engine } from '../src/compute/engine.js';
import { Tracer, TWO_PI } from '../src/compute/trace.js';
import { SectionLines } from '../src/compute/section.js';
import { buildField } from '../src/field/field.js';
import { PRESETS, presetSpec } from '../src/presets.js';
import { spec, R0, psiP, exactPsi } from './solovev.js';

const engine = new Engine();
const info = await engine.setField(spec);

// psi_P of the last closed surface that the scan found
const edgeP = psiP(R0 + engine.scan.lcfs.s, 0);

/**
 * psi inside the cross-section of the last closed surface scaled up by rho about the axis (R0, 0),
 * as in exactPsi(): the flux of B_phi = B0 R0 / R through the scaled region, computed on the
 * original one, where it is rho^2 B0 R0 / (R0 + rho (R - R0)).
 */
function scaledPsi(rho, n = 20000) {
  const { B0, kappa } = spec.params;
  const C = kappa * B0 * R0 * R0 / (2 * spec.params.q0);
  const a = 2 * Math.sqrt(edgeP / C);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = -Math.PI / 2 + (i + 0.5) * Math.PI / n;
    const R = R0 * Math.sqrt(1 + a * Math.sin(t));
    const zMax = kappa * R0 * R0 / R * Math.sqrt(edgeP / C) * Math.cos(t);
    const dR = R0 * R0 * a * Math.cos(t) / (2 * R) * (Math.PI / n);
    sum += 2 * zMax * rho * rho / (R0 + rho * (R - R0)) * dR;
  }
  return B0 * R0 * sum / TWO_PI;
}

/** The exact psi at (R, Z) as the page defines it: on the flux surface inside, by scaling outside. */
function exactLabel(R, Z) {
  if (psiP(R, Z) <= edgeP) return exactPsi(psiP(R, Z), 2000);
  let lo = 1, hi = 4;                         // the scale that brings (R, Z) onto the last closed surface
  for (let k = 0; k < 60; k++) {
    const rho = 0.5 * (lo + hi);
    if (psiP(R0 + (R - R0) / rho, Z / rho) > edgeP) lo = rho; else hi = rho;
  }
  return scaledPsi(0.5 * (lo + hi), 2000);
}

test('start points are uniform in psi inside the last closed surface', () => {
  const n = 3000;
  const points = engine.startPoints(n, 11);
  assert.equal(points.length, 3 * n);
  const u = [];                                   // psi of each point as a fraction of the largest psi
  for (let i = 0; i < n; i++) {
    const R = points[3 * i], Z = points[3 * i + 1], given = points[3 * i + 2];
    assert.ok(given >= CFG.SECTION_PSI_MIN && given <= 1, `psi ${given}`);
    u.push(exactPsi(psiP(R, Z), 2000) / info.psiMax);
    assert.ok(Math.abs(given - u[i]) < 5e-3, `psi ${given}, exactly ${u[i]}`);
  }
  u.sort((a, b) => a - b);
  assert.ok(u[n - 1] <= 1 + 1e-3, `a point outside the last closed surface: ${u[n - 1]}`);
  assert.ok(u[0] > 0.5 * CFG.SECTION_PSI_MIN && u[0] < 1.5 * CFG.SECTION_PSI_MIN, `innermost point at ${u[0]}`);
  // Kolmogorov-Smirnov distance from the uniform distribution on [psi_min, 1]: 0.025 would be
  // exceeded by 5 % of truly uniform samples of this size
  let distance = 0;
  u.forEach((x, i) => {
    const uniform = (x - CFG.SECTION_PSI_MIN) / (1 - CFG.SECTION_PSI_MIN);
    distance = Math.max(distance, Math.abs((i + 0.5) / n - uniform));
  });
  assert.ok(distance < 0.035, `distance from uniform: ${distance}`);
});

test('start points are spread around the axis as the flux is', () => {
  const n = 2000;
  const points = engine.startPoints(n, 5);
  let inboard = 0, above = 0;
  for (let i = 0; i < n; i++) {
    if (points[3 * i] < R0) inboard++;
    if (points[3 * i + 1] > 0) above++;
  }
  // most of the flux is inboard of the axis: the surfaces reach further in than out, and B_phi ~ 1/R
  const edge = psiP(R0 + engine.scan.lcfs.s, 0);
  const expected = exactPsi(edge, 20000, 0) / exactPsi(edge);
  const sigma = Math.sqrt(expected * (1 - expected) / n);
  assert.ok(expected > 0.6, `inboard share of the flux: ${expected}`);
  assert.ok(Math.abs(inboard / n - expected) < 3.5 * sigma, `inboard ${inboard / n}, expected ${expected}`);
  assert.ok(Math.abs(above / n - 0.5) < 3.5 * 0.5 / Math.sqrt(n), `above the midplane: ${above / n}`);
});

test('outside the last closed surface psi is the flux through its scaled cross-section', () => {
  assert.equal(info.section.psiLimit, CFG.SECTION_PSI_LIMIT);
  // the region of the start points reaches out to the scaled cross-section with the largest psi
  const rho = engine.regionScale(CFG.SECTION_PSI_LIMIT);
  assert.ok(rho > 1.2, `scale ${rho}`);
  const exactTop = scaledPsi(rho) / exactPsi(edgeP);
  assert.ok(Math.abs(exactTop - CFG.SECTION_PSI_LIMIT) < 3e-3 * CFG.SECTION_PSI_LIMIT, `psi there: ${exactTop}`);
  assert.equal(engine.regionScale(0.5), 1);
  assert.equal(engine.regionScale(1), 1);
  assert.ok(engine.regionScale(1.5) > 1 && engine.regionScale(1.5) < rho);

  const n = 3000, top = 1.6;
  const points = engine.startPoints(n, 12, top);
  assert.equal(points.length, 3 * n);
  const u = [];
  let outside = 0;
  for (let i = 0; i < n; i++) {
    const R = points[3 * i], Z = points[3 * i + 1], given = points[3 * i + 2];
    const exact = exactLabel(R, Z) / info.psiMax;
    assert.ok(Math.abs(given - exact) < 5e-3 * Math.max(exact, 1), `psi ${given}, exactly ${exact} at (${R}, ${Z})`);
    assert.ok(given <= top, `psi ${given}`);
    if (psiP(R, Z) > edgeP) outside++;
    u.push(exact);
  }
  // uniform in psi from the cut-off to psi_max: the part outside the last closed surface as expected
  const least = CFG.SECTION_PSI_MIN;
  const expected = (top - 1) / (top - least);
  const sigma = Math.sqrt(expected * (1 - expected) / n);
  assert.ok(Math.abs(outside / n - expected) < 3.5 * sigma, `outside ${outside / n}, expected ${expected}`);
  u.sort((a, b) => a - b);
  let distance = 0;
  u.forEach((x, i) => { distance = Math.max(distance, Math.abs((i + 0.5) / n - (x - least) / (top - least))); });
  assert.ok(distance < 0.035, `distance from uniform: ${distance}`);
});

test('below the last closed surface the start points stay inside psi_max', () => {
  const n = 1000, top = 0.3;
  const points = engine.startPoints(n, 13, top);
  assert.equal(points.length, 3 * n);
  for (let i = 0; i < n; i++) {
    const exact = exactPsi(psiP(points[3 * i], points[3 * i + 1]), 2000) / info.psiMax;
    assert.ok(exact < top + 5e-3 && exact > 0.5 * CFG.SECTION_PSI_MIN * top, `psi ${exact}`);
  }
});

test('a larger psi_max keeps the start points of a smaller one, in the same order', () => {
  const small = engine.startPoints(60, 21, 1), large = engine.startPoints(200, 21, 1.8);
  const kept = [];
  for (let i = 0; i < large.length / 3; i++) if (large[3 * i + 2] <= 1) kept.push(...large.subarray(3 * i, 3 * i + 3));
  assert.ok(kept.length >= small.length, `${kept.length / 3} points inside`);
  assert.deepEqual(kept.slice(0, small.length), Array.from(small));
});

test('the same seed gives the same start points, and a longer draw starts with them', () => {
  const short = engine.startPoints(50, 3), long = engine.startPoints(200, 3);
  assert.deepEqual(Array.from(long.subarray(0, 150)), Array.from(short));
  assert.notDeepEqual(Array.from(engine.startPoints(50, 4)), Array.from(short));
});

test('every crossing of a field line lies on its flux surface, in any plane', () => {
  const field = buildField(spec);
  const options = { rtol: 1e-10, atol: 1e-13, hmax: CFG.TRACE_HMAX };
  const starts = engine.startPoints(6, 1);
  const out = new Float64Array(2 * 80);
  for (const phi0 of [0, 2]) {
    const lines = new SectionLines(field.B, options, phi0);
    for (let i = 0; i < 6; i++) lines.add(i, starts[3 * i], starts[3 * i + 1]);
    for (let i = 0; i < 6; i++) {
      assert.equal(lines.advance(i, 80, out), 80);
      assert.equal(lines.done(i), 80);
      const c = psiP(starts[3 * i], starts[3 * i + 1]);
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < 80; k++) {
        assert.ok(Math.abs(psiP(out[2 * k], out[2 * k + 1]) - c) < 1e-7 * c, `line ${i}, crossing ${k}`);
        lo = Math.min(lo, out[2 * k]); hi = Math.max(hi, out[2 * k]);
      }
      assert.ok(hi - lo > 1e-3, 'the crossings move around the surface');
    }
  }
});

test('crossings agree with one long integration (stellarator, plane away from phi = 0)', () => {
  const field = buildField(presetSpec(PRESETS.find(p => p.id === 'l2')));
  const options = { rtol: 1e-11, atol: 1e-14, hmax: CFG.TRACE_HMAX };
  const phi0 = 1.3, start = [1.06, 0.01], turns = 25;
  const lines = new SectionLines(field.B, options, phi0);
  lines.add(7, ...start);
  const out = new Float64Array(2 * turns);
  assert.equal(lines.advance(7, turns, out), turns);

  const tracer = new Tracer(field.B, options);       // phi simply keeps growing here
  assert.ok(tracer.start(...start, 0));
  for (let k = 0; k < turns; k++) {
    assert.ok(tracer.advanceTo(phi0 + TWO_PI * k));
    assert.ok(Math.hypot(out[2 * k] - tracer.R, out[2 * k + 1] - tracer.Z) < 1e-8, `crossing ${k}`);
  }
});

test('following a line further continues where it stopped', () => {
  const field = buildField(spec);
  const options = { rtol: 1e-9, atol: 1e-12, hmax: CFG.TRACE_HMAX };
  const make = () => { const l = new SectionLines(field.B, options, 0.7); l.add(0, R0 + 0.2, 0.03); return l; };
  const once = new Float64Array(400), parts = new Float64Array(400);
  assert.equal(make().advance(0, 200, once), 200);
  const lines = make();
  assert.equal(lines.advance(0, 100, parts), 100);
  assert.equal(lines.advance(0, 100, parts), 0);                 // already there
  assert.equal(lines.advance(0, 200, parts, 200), 100);
  assert.deepEqual(parts, once);
});

test('a line that leaves the box is lost and gets no more crossings', () => {
  const field = buildField(spec);
  const options = { rtol: 1e-9, atol: 1e-12, hmax: CFG.TRACE_HMAX, Rmin: 0.5 * R0, Rmax: 1.5 * R0, Zmin: -R0, Zmax: R0 };
  const lines = new SectionLines(field.B, options, 0);
  lines.add(0, 1.48 * R0, 0);                      // on an open contour of the poloidal flux
  const out = new Float64Array(2 * 500);
  const n = lines.advance(0, 500, out);
  assert.ok(n < 500 && lines.lost(0), `${n} crossings`);
  assert.equal(lines.advance(0, 500, out), 0);
});
