// The example fields: both coordinate systems agree, B is divergence-free, vacuum fields are curl-free.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildField, analyze } from '../src/field/field.js';
import { PRESETS, presetSpec } from '../src/presets.js';

// points (R, phi, Z) where the fields are compared; one example is only defined near its own axis
const NEAR_R0 = [[1.05, 0.3, 0.04], [0.93, 2.1, -0.06], [1.1, 4.4, 0.02], [0.98, 5.9, 0.07]];
const POINTS_OF = { closed: [[0.95, 0.3, 0.18], [0.8, 2.1, -0.2], [0.9, 4.4, 0.1], [0.84, 5.9, -0.19]] };

// B in Cartesian components at a Cartesian point, from the cylindrical field function
function cartesianB(field, x, y, z) {
  const R = Math.hypot(x, y), phi = Math.atan2(y, x);
  const b = new Float64Array(3);
  field.B(R, phi, z, b);
  return [b[0] * Math.cos(phi) - b[1] * Math.sin(phi), b[0] * Math.sin(phi) + b[1] * Math.cos(phi), b[2]];
}

for (const preset of PRESETS) {
  const POINTS = POINTS_OF[preset.id] || NEAR_R0;

  test(`${preset.id}: (R, φ, Z) and (x, y, z) formulas describe the same field`, () => {
    const cyl = buildField(presetSpec(preset, 'cyl')), cart = buildField(presetSpec(preset, 'cart'));
    const a = new Float64Array(3), b = new Float64Array(3);
    for (const [R, phi, Z] of POINTS) {
      cyl.B(R, phi, Z, a); cart.B(R, phi, Z, b);
      assert.ok(a.every(Number.isFinite), `B = ${a} at ${[R, phi, Z]}`);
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
    const force = new Float64Array(3);
    for (const [R, phi, Z] of NEAR_R0) {
      // (curl B) x B, from the exact derivatives of the formulas
      field.force(R, phi, Z, force);
      assert.ok(Math.hypot(...force) < 1e-12, `(curl B) x B = ${force}`);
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
  assert.deepEqual(analyze(spec), { params: ['B0', 'R0', 'eps', 'N'], errors: [null], definitions: null });
  const bad = analyze({ coords: 'cyl', mode: 'B', formulas: ['B0*(', 'R +', 'k*Z'] });
  assert.equal(bad.errors.filter(Boolean).length, 2);
  assert.deepEqual(bad.params, ['k']);
});

// ---- auxiliary definitions ---------------------------------------------------------------

const withDefinitions = {
  coords: 'cart', mode: 'B', params: { eps: 0.5 },
  formulas: ['(2*z*x - (a/b)*F*y)/s', '(2*z*y + (b/a)*F*x)/s', '1 - s'],
  // in no particular order
  definitions: 'F = sqrt(1 - (1 - s)^2 - 4*z^2)\ns = x^2/a^2 + y^2/b^2;  a = sqrt(1 + eps)\n\nb = sqrt(1 - eps)',
};

test('definitions: the formulas mean the same as with everything written out', () => {
  const s = '(x^2/(1 + eps) + y^2/(1 - eps))', F = `sqrt(1 - (1 - ${s})^2 - 4*z^2)`;
  const writtenOut = {
    ...withDefinitions, definitions: '',
    formulas: [`(2*z*x - sqrt((1 + eps)/(1 - eps))*${F}*y)/${s}`, `(2*z*y + sqrt((1 - eps)/(1 + eps))*${F}*x)/${s}`, `1 - ${s}`],
  };
  const one = buildField(withDefinitions), other = buildField(writtenOut);
  const a = new Float64Array(3), b = new Float64Array(3);
  for (const [R, phi, Z] of POINTS_OF.closed) {
    one.B(R, phi, Z, a); other.B(R, phi, Z, b);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-13, `${a} vs ${b}`);
    assert.ok(Math.abs(one.divB(R, phi, Z)) < 1e-12);
  }
});

test('definitions: defined names are not parameters; parameters inside definitions are', () => {
  assert.deepEqual(analyze(withDefinitions), { params: ['eps'], errors: [null, null, null], definitions: null });
  // an unfinished definition does not turn its name into a parameter
  const typing = analyze({ ...withDefinitions, definitions: 'a = sqrt(1 + eps)\nb = sqrt(1 -\ns = x^2/a^2\nF = k*s' });
  assert.deepEqual(typing.params, ['eps', 'k']);
  assert.match(typing.definitions, /^Line 2: b: /);
});

test('definitions: problems are reported, and attributed to the definitions', () => {
  const problem = definitions => {
    const spec = { ...withDefinitions, definitions };
    const found = analyze(spec).definitions;
    assert.throws(() => buildField(spec), e => e.formula === 'definitions' && e.message === found);
    return found;
  };
  assert.match(problem('a = b\nb = a + 1\ns = 1\nF = 1'), /defined in terms of itself/);
  assert.match(problem('x = 2\na = 1; b = 1; s = 1; F = 1'), /"x" is a coordinate/);
  assert.match(problem('a = 1; a = 2; b = 1; s = 1; F = 1'), /"a" is defined twice/);
  assert.match(problem('sqrt = 3'), /"sqrt" is built in/);
  assert.match(problem('a + 1'), /expected  name = formula/);
});
