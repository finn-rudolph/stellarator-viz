// End-to-end checks against a field with known answers: the Solov'ev tokamak.
//
//   poloidal flux   psi_P = C [ (R^2 - R0^2)^2 / (4 R0^4) + R^2 Z^2 / (kappa^2 R0^4) ],  C = kappa B0 R0^2 / (2 q0)
//   B = grad psi_P x grad phi + (B0 R0 / R) e_phi
//
// Known: field lines stay on psi_P = const; iota on the axis is 1/q0; the toroidal flux inside a
// surface is B0 R0 ∫∫ dR dZ / R over the region psi_P <= c, a one-dimensional integral.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as CFG from '../config.js';
import { Engine } from '../src/compute/engine.js';
import { Tracer, TWO_PI } from '../src/compute/trace.js';
import { probe } from '../src/compute/scan.js';
import { buildField } from '../src/field/field.js';
import { PRESETS, presetSpec } from '../src/presets.js';

const preset = PRESETS.find(p => p.id === 'tokamak');
const spec = presetSpec(preset);
const { B0, R0, q0, kappa } = spec.params;
const C = kappa * B0 * R0 * R0 / (2 * q0);
const psiP = (R, Z) => C * ((R * R - R0 * R0) ** 2 / (4 * R0 ** 4) + R * R * Z * Z / (kappa * kappa * R0 ** 4));

// psi = Psi_T / 2 pi inside the surface psi_P = c, by the substitution R^2 = R0^2 (1 + 2 sqrt(c/C) sin t)
function exactPsi(c) {
  const a = 2 * Math.sqrt(c / C), n = 20000;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = -Math.PI / 2 + (i + 0.5) * Math.PI / n;
    const R2 = R0 * R0 * (1 + a * Math.sin(t)), R = Math.sqrt(R2);
    const zMax = kappa * R0 * R0 / R * Math.sqrt(c / C) * Math.cos(t);
    const dR = R0 * R0 * a * Math.cos(t) / (2 * R) * (Math.PI / n);
    sum += 2 * zMax / R * dR;
  }
  return B0 * R0 * sum / TWO_PI;
}

test('integrator: field lines stay on their flux surface, dense output is accurate', () => {
  const field = buildField(spec);
  const tracer = new Tracer(field.B, { rtol: 1e-10, atol: 1e-13 });
  const start = [R0 + 0.2, 0.05];
  const c = psiP(...start);
  assert.ok(tracer.start(...start, 0));
  // sample the dense output in the middle of every step and compare with the invariant
  let worstDense = 0;
  const pt = new Float64Array(2);
  tracer.onStep = (x0, x1) => {
    tracer.dense(0.5 * (x0 + x1), pt);
    worstDense = Math.max(worstDense, Math.abs(psiP(pt[0], pt[1]) - c) / c);
  };
  for (let turn = 0; turn < 100; turn++) { assert.ok(tracer.advanceTo(TWO_PI)); tracer.rebase(); }
  assert.ok(Math.abs(psiP(tracer.R, tracer.Z) - c) / c < 1e-7, 'drift after 100 turns');
  assert.ok(worstDense < 1e-6, `dense output off the surface by ${worstDense}`);
});

test('axis, rotational transform and flux label agree with the closed forms', async () => {
  const engine = new Engine();
  const info = await engine.setField(spec);
  assert.ok(Math.abs(info.axis.R - R0) < 1e-9 && Math.abs(info.axis.Z) < 1e-9, 'axis at R0');
  assert.deepEqual(info.warnings, []);

  const cfg = { maxGap: CFG.MAX_GAP, maxRoughness: CFG.MAX_ROUGHNESS };
  // close to the axis iota -> 1/q0
  const inner = probe(engine.ctx, 0.004, 200, 3200, cfg);
  assert.equal(inner.kind, 'surface');
  assert.ok(Math.abs(inner.iota - 1 / q0) < 1e-4, `iota near the axis ${inner.iota} vs ${1 / q0}`);

  for (const s of [0.05, 0.15, 0.25, 0.31]) {
    const p = probe(engine.ctx, s, 200, 3200, cfg);
    assert.equal(p.kind, 'surface');
    const exact = exactPsi(psiP(R0 + s, 0));
    assert.ok(Math.abs(p.psi - exact) < 1e-4 * exact, `psi at s = ${s}: ${p.psi} vs ${exact}`);
  }
});

test('surfaceAt returns the surface that was asked for, with B tangent to the mesh', async () => {
  const engine = new Engine();
  const info = await engine.setField(spec);
  const field = buildField(spec);
  const b = new Float64Array(3);
  for (const f of [0.1, 0.5, 0.95]) {
    const r = engine.surfaceAt(f * info.psiMax);
    assert.equal(r.kind, 'surface');
    assert.ok(Math.abs(r.psi - f * info.psiMax) < 2e-3 * info.psiMax);
    const { positions, normals } = r.mesh;
    let worst = 0;
    for (let v = 0; v < positions.length / 3; v += 7) {
      const x = positions[3 * v], y = positions[3 * v + 1], z = positions[3 * v + 2];
      const R = Math.hypot(x, y), phi = Math.atan2(y, x);
      field.B(R, phi, z, b);
      const bx = b[0] * Math.cos(phi) - b[1] * Math.sin(phi), by = b[0] * Math.sin(phi) + b[1] * Math.cos(phi);
      const dot = bx * normals[3 * v] + by * normals[3 * v + 1] + b[2] * normals[3 * v + 2];
      worst = Math.max(worst, Math.abs(dot) / Math.hypot(bx, by, b[2]));
    }
    assert.ok(worst < 5e-3, `B.n/|B| up to ${worst}`);
    // all vertices on one level set of the poloidal flux
    let lo = Infinity, hi = -Infinity;
    for (let v = 0; v < positions.length / 3; v += 5) {
      const c = psiP(Math.hypot(positions[3 * v], positions[3 * v + 1]), positions[3 * v + 2]);
      lo = Math.min(lo, c); hi = Math.max(hi, c);
    }
    assert.ok((hi - lo) / hi < 2e-3, `mesh spread across flux surfaces: ${(hi - lo) / hi}`);
  }
});

test('island chain: no surface at iota = 1/2, a Poincare cloud instead', async () => {
  const engine = new Engine();
  const islands = presetSpec(PRESETS.find(p => p.id === 'islands'));
  const info = await engine.setField(islands);
  const table = info.table;
  // find the jump in the table where iota crosses 1/2
  let k = table.iota.findIndex(v => v < 0.5);
  assert.ok(k > 0, 'iota crosses 1/2 inside the plasma');
  const psi = 0.5 * (table.psi[k - 1] + table.psi[k]);
  const r = engine.surfaceAt(psi);
  assert.equal(r.kind, 'cloud');
  assert.ok(Math.abs(r.iota - 0.5) < 1e-3, `iota of the island chain: ${r.iota}`);
  assert.equal(r.cloud.count, CFG.CLOUD_POINTS);
  // same psi, same cloud
  const again = engine.surfaceAt(psi);
  assert.deepEqual(Array.from(again.cloud.positions.subarray(0, 30)), Array.from(r.cloud.positions.subarray(0, 30)));
});
