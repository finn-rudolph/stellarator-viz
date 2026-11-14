// The example fields: both coordinate systems agree, B is divergence-free, vacuum fields are curl-free.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildField, analyze } from '../src/field/field.js';
import { PRESETS, presetSpec } from '../src/presets.js';

const POINTS = [[1.05, 0.3, 0.04], [0.93, 2.1, -0.06], [1.1, 4.4, 0.02], [0.98, 5.9, 0.07]];

// B in Cartesian components at a Cartesian point, from the cylindrical field function
function cartesianB(field, x, y, z) {
  const R = Math.hypot(x, y), phi = Math.atan2(y, x);
  const b = new Float64Array(3);
  field.B(R, phi, z, b);
  return [b[0] * Math.cos(phi) - b[1] * Math.sin(phi), b[0] * Math.sin(phi) + b[1] * Math.cos(phi), b[2]];
}

for (const preset of PRESETS) {
  test(`${preset.id}: (R, φ, Z) and (x, y, z) formulas describe the same field`, () => {
    const cyl = buildField(presetSpec(preset, 'cyl')), cart = buildField(presetSpec(preset, 'cart'));
    const a = new Float64Array(3), b = new Float64Array(3);
    for (const [R, phi, Z] of POINTS) {
      cyl.B(R, phi, Z, a); cart.B(R, phi, Z, b);
      for (let i = 0; i < 3; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-11 * (1 + Math.abs(a[i])), `${a} vs ${b}`);
    }
  });

  test(`${preset.id}: divergence-free`, () => {
    for (const coords of ['cyl', 'cart']) {
      const field = buildField(presetSpec(preset, coords));
      for (const [R, phi, Z] of POINTS) {
        assert.ok(Math.abs(field.divB(R, phi, Z)) < 1e-9, `div B = ${field.divB(R, phi, Z)} at ${[R, phi, Z]} (${coords})`);
      }
    }
  });
}

for (const id of ['l2', 'l3', 'dommaschk']) {
  test(`${id}: curl-free (vacuum field)`, () => {
    const field = buildField(presetSpec(PRESETS.find(p => p.id === id)));
    const h = 1e-4;
    for (const [R, phi, Z] of POINTS) {
      const p = [R * Math.cos(phi), R * Math.sin(phi), Z];
      // J[i][j] = dB_i/dx_j by central differences
      const J = [0, 1, 2].map(() => [0, 0, 0]);
      for (let j = 0; j < 3; j++) {
        const hi = p.slice(), lo = p.slice();
        hi[j] += h; lo[j] -= h;
        const bh = cartesianB(field, ...hi), bl = cartesianB(field, ...lo);
        for (let i = 0; i < 3; i++) J[i][j] = (bh[i] - bl[i]) / (2 * h);
      }
      const curl = [J[2][1] - J[1][2], J[0][2] - J[2][0], J[1][0] - J[0][1]];
      const scale = Math.max(...J.flat().map(Math.abs));
      for (const c of curl) assert.ok(Math.abs(c) < 1e-6 * (1 + scale), `curl B = ${curl} at ${p}`);
    }
  });
}

test('free names in the formulas become parameters, in order of appearance', () => {
  const spec = presetSpec(PRESETS.find(p => p.id === 'l2'));
  assert.deepEqual(analyze(spec), { params: ['B0', 'R0', 'eps', 'N'], errors: [null] });
  const bad = analyze({ coords: 'cyl', mode: 'B', formulas: ['B0*(', 'R +', 'k*Z'] });
  assert.equal(bad.errors.filter(Boolean).length, 2);
  assert.deepEqual(bad.params, ['k']);
});
