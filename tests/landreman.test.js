// The two analytic three-dimensional equilibria of Landreman (2026), against the paper.
//
//   closed    iota = 2 everywhere, eqs. (2.1)-(2.2); flux label psi = (x^2 + y^2 + 4 z^2 + |B|^2 - 2 + eps^2)/4,
//             pressure p = p_a - 2 psi, axis at R = sqrt(1 - eps^2), toroidal flux pi a b psi
//   sheared   eqs. (3.1)-(3.2) in complex form; psi = (sin^2(lambda z) + (lambda B_z)^2)/2, p = p_a - psi/lambda^2;
//             for eps = 2, S = 1: iota = 2.28690 on the axis and 2.2878 on the surface psi = 1/200
//
// This page counts the poloidal angle the other way round than the paper, so its iota is negative.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as CFG from '../config.js';
import { Engine } from '../src/compute/engine.js';
import { probe } from '../src/compute/scan.js';
import { pressureContour } from '../src/compute/pressure.js';
import { buildField } from '../src/field/field.js';
import { PRESETS, presetSpec } from '../src/presets.js';

const preset = id => PRESETS.find(p => p.id === id);
const POINTS = {
  closed: [[0.95, 0.3, 0.18], [0.8, 2.1, -0.2], [0.9, 4.4, 0.1], [0.84, 5.9, -0.19]],
  sheared: [[0.7, 0.3, 0.04], [0.93, 2.1, -0.06], [1.5, 1.4, 0.02], [0.66, 5.9, 0.07]],
};

// ---- the paper's formulas, written out directly (complex numbers as [re, im]) -------------------

const mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const div = (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
const sqrt = a => { const m = Math.hypot(a[0], a[1]); return [Math.sqrt((m + a[0]) / 2), (a[1] < 0 ? -1 : 1) * Math.sqrt((m - a[0]) / 2)]; };
const sin = a => [Math.sin(a[0]) * Math.cosh(a[1]), Math.cos(a[0]) * Math.sinh(a[1])];
const cos = a => [Math.cos(a[0]) * Math.cosh(a[1]), -Math.sin(a[0]) * Math.sinh(a[1])];
const phase = t => [Math.cos(t), Math.sin(t)];

const PAPER = {
  closed({ eps }, x, y, z) {
    const a = Math.sqrt(1 + eps), b = Math.sqrt(1 - eps);
    const s = x * x / (a * a) + y * y / (b * b), F = Math.sqrt(1 - (1 - s) ** 2 - 4 * z * z);
    return [(2 * z * x - a / b * F * y) / s, (2 * z * y + b / a * F * x) / s, 1 - s];
  },
  sheared({ eps, S, lambda }, x, y, z) {
    const omega = [x, y], conj = [x, -y];
    const ratio = div([eps, 0], mul(conj, conj));
    const K = mul(conj, sqrt([1 + ratio[0], ratio[1]]));
    const Xi = mul(omega, K);
    Xi[0] += Math.PI / 2 - S;
    const horizontal = mul(phase(-lambda * z), div(mul([0, 1], sin(Xi)), [2 * K[0], 2 * K[1]]));
    return [horizontal[0], horizontal[1], mul(phase(-lambda * z), cos(Xi))[0] / lambda];
  },
};

// the paper's pressure up to a constant, from the field in cylindrical components
function pressure(id, spec, field) {
  const b = new Float64Array(3);
  const { lambda } = spec.params;
  if (id === 'closed') {
    return (R, phi, Z) => { field.B(R, phi, Z, b); return -(R * R + 4 * Z * Z + b[0] * b[0] + b[1] * b[1] + b[2] * b[2]) / 2; };
  }
  return (R, phi, Z) => { field.B(R, phi, Z, b); return -(Math.sin(lambda * Z) ** 2 + (lambda * b[2]) ** 2) / (2 * lambda * lambda); };
}

// largest relative spread of a function over the vertices of a mesh
function spread(mesh, f) {
  let lo = Infinity, hi = -Infinity;
  for (let v = 0; v < mesh.positions.length / 3; v += 3) {
    const x = mesh.positions[3 * v], y = mesh.positions[3 * v + 1];
    const value = f(Math.hypot(x, y), Math.atan2(y, x), mesh.positions[3 * v + 2]);
    lo = Math.min(lo, value); hi = Math.max(hi, value);
  }
  return { lo, hi, relative: (hi - lo) / Math.abs(hi) };
}

for (const id of ['closed', 'sheared']) {
  test(`${id}: the formulas are the paper's`, () => {
    for (const coords of ['cyl', 'cart']) {
      const spec = presetSpec(preset(id), coords);
      const field = buildField(spec);
      const b = new Float64Array(3);
      for (const [R, phi, Z] of POINTS[id]) {
        field.B(R, phi, Z, b);
        const [bx, by, bz] = PAPER[id](spec.params, R * Math.cos(phi), R * Math.sin(phi), Z);
        const want = [bx * Math.cos(phi) + by * Math.sin(phi), -bx * Math.sin(phi) + by * Math.cos(phi), bz];
        for (let i = 0; i < 3; i++) assert.ok(Math.abs(b[i] - want[i]) < 1e-13, `${coords}: ${b} vs ${want}`);
      }
    }
  });

  test(`${id}: (curl B) x B is the gradient of the paper's pressure`, () => {
    for (const coords of ['cyl', 'cart']) {
      const spec = presetSpec(preset(id), coords);
      const field = buildField(spec);
      const p = pressure(id, spec, field);
      const f = new Float64Array(3), h = 1e-5;
      for (const [R, phi, Z] of POINTS[id]) {
        field.force(R, phi, Z, f);
        const gradient = [
          (p(R + h, phi, Z) - p(R - h, phi, Z)) / (2 * h),
          (p(R, phi + h, Z) - p(R, phi - h, Z)) / (2 * h * R),
          (p(R, phi, Z + h) - p(R, phi, Z - h)) / (2 * h),
        ];
        assert.ok(Math.hypot(...f) > 1e-3, 'there is a pressure gradient');
        for (let i = 0; i < 3; i++) assert.ok(Math.abs(f[i] - gradient[i]) < 1e-8, `${coords}: ${f} vs ${gradient}`);
      }
    }
  });
}

test('closed: axis, surfaces of constant pressure, flux and iota as in the paper', async () => {
  const spec = presetSpec(preset('closed'));
  const { eps } = spec.params;
  // every point is a fixed point of the return map here: the axis has to come from the pressure
  spec.axisGuess = ['sqrt(1 - eps^2) + 0.03', '0.02'];
  const engine = new Engine();
  const info = await engine.setField(spec);
  assert.ok(Math.abs(info.axis.R - Math.sqrt(1 - eps * eps)) < 1e-9 && Math.abs(info.axis.Z) < 1e-9, `axis at ${info.axis.R}, ${info.axis.Z}`);
  assert.deepEqual(info.warnings, []);
  assert.ok(info.table.iota.every(iota => iota === -2), `iota ${info.table.iota}`);

  const field = buildField(spec);
  const p = pressure('closed', spec, field);
  const psiPaper = (R, phi, Z) => (-2 * p(R, phi, Z) - 2 + eps * eps) / 4;
  const b = new Float64Array(3);
  for (const fraction of [0.1, 0.6, 1]) {
    const r = engine.surfaceAt(fraction * info.psiMax);
    assert.equal(r.kind, 'surface');
    assert.ok(r.closedLines);
    assert.equal(r.iota, -2);
    assert.ok(Math.abs(r.psi - fraction * info.psiMax) < 2e-3 * info.psiMax);
    // the mesh lies on one surface of the paper's flux label ...
    const level = spread(r.mesh, psiPaper);
    assert.ok(level.relative < 5e-4, `psi of the paper varies by ${level.relative} over the mesh`);
    // ... whose toroidal flux is pi a b psi; the flux label of this page is that divided by 2 pi
    const expected = Math.sqrt(1 - eps * eps) * 0.5 * (level.lo + level.hi) / 2;
    assert.ok(Math.abs(r.psi / expected - 1) < 1e-4, `psi ${r.psi} vs ${expected}`);
    // the field lines drawn on it are field lines: they close after one turn and follow B
    const { points, positions } = r.mesh.lines;
    for (const l of [0, 7, 19]) {
      const at = k => [0, 1, 2].map(c => positions[3 * (l * points + k) + c]);
      const first = at(0), last = at(points - 1);
      assert.ok(Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2]) < 1e-6, 'the line closes');
      const k = 50, [x, y, z] = at(k), ahead = at(k + 1), behind = at(k - 1);
      const R = Math.hypot(x, y), phi = Math.atan2(y, x);
      field.B(R, phi, z, b);
      const B = [b[0] * Math.cos(phi) - b[1] * Math.sin(phi), b[0] * Math.sin(phi) + b[1] * Math.cos(phi), b[2]];
      const t = [0, 1, 2].map(c => ahead[c] - behind[c]);
      const cosine = (B[0] * t[0] + B[1] * t[1] + B[2] * t[2]) / (Math.hypot(...B) * Math.hypot(...t));
      assert.ok(cosine > 1 - 1e-4, `line ${l} against B: cosine ${cosine}`);
    }
  }
  // the Poincare section has a region to start from
  assert.equal(engine.startPoints(20, 1).length, 60);
});

test('closed: no surface of constant pressure where there is no pressure gradient', () => {
  // a vacuum field: (curl B) x B vanishes
  const field = buildField(presetSpec(preset('l2')));
  assert.equal(pressureContour(field, { R: 1, Z: 0 }, 1.05, 0, 64), null);
  // the tokamak has one: its curves of constant pressure are those of the poloidal flux
  const tokamak = presetSpec(preset('tokamak'));
  const ring = pressureContour(buildField(tokamak), { R: 1, Z: 0 }, 1.2, 0, 64);
  const { R0, kappa } = tokamak.params;
  const psiP = (R, Z) => (R * R - R0 * R0) ** 2 / (4 * R0 ** 4) + R * R * Z * Z / (kappa * kappa * R0 ** 4);
  for (let i = 0; i < 64; i++) assert.ok(Math.abs(psiP(ring[2 * i], ring[2 * i + 1]) / psiP(1.2, 0) - 1) < 1e-8);
});

test('sheared: axis, rotational transform and surfaces as in the paper', async () => {
  const spec = presetSpec(preset('sheared'));
  const { eps, S } = spec.params;                       // the paper's example: eps = 2, S = 1
  const semiAxis = sigma => Math.sqrt((Math.sqrt(4 * sigma * sigma + eps * eps) - eps) / 2);
  const engine = new Engine();
  const info = await engine.setField(spec);
  assert.ok(Math.abs(info.axis.R - semiAxis(S)) < 1e-8 && Math.abs(info.axis.Z) < 1e-8, `axis at ${info.axis.R}, ${info.axis.Z}`);
  assert.deepEqual(info.warnings, []);

  const cfg = { maxGap: CFG.MAX_GAP, maxRoughness: CFG.MAX_ROUGHNESS };
  const onAxis = probe(engine.ctx, 0.002, 200, 3200, cfg);
  assert.equal(onAxis.kind, 'surface');
  assert.ok(Math.abs(-onAxis.iota - 2.28690) < 2e-5, `iota near the axis: ${onAxis.iota}`);
  // the surface psi = 1/200 crosses the outboard midplane at sigma = S + asin(0.1)
  const outer = probe(engine.ctx, semiAxis(S + Math.asin(0.1)) - semiAxis(S), 200, 3200, cfg);
  assert.equal(outer.kind, 'surface');
  assert.ok(Math.abs(-outer.iota - 2.2878) < 1e-4, `iota at psi = 1/200: ${outer.iota}`);

  // the scan stops at the surface psi = 1/8 of the paper, and meshes lie on the paper's surfaces
  const p = pressure('sheared', spec, buildField(spec));
  const psiPaper = (R, phi, Z) => -(spec.params.lambda ** 2) * p(R, phi, Z);
  const edge = engine.surfaceAt(info.psiMax);
  assert.equal(edge.kind, 'surface');
  const level = spread(edge.mesh, psiPaper);
  assert.ok(Math.abs(level.hi - 0.125) < 1e-4 && level.relative < 1e-4, `psi of the paper on the outermost surface: ${level.lo}..${level.hi}`);
});
