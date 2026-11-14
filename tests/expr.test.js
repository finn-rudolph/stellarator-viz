// Formula parser, symbolic derivatives and the special functions.  Run with:  node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, prepare, freeSymbols, simplify, evaluateConstant, ExprError } from '../src/math/expr.js';
import { diff } from '../src/math/diff.js';
import { compile } from '../src/math/compile.js';
import { besselI, dommaschkValue } from '../src/math/special.js';

const VARS = ['R', 'phi', 'Z'];
function fn(src, params = {}) {
  const f = compile([prepare(parse(src), params, VARS)], VARS);
  const out = new Float64Array(1);
  return (R, phi, Z) => { f(R, phi, Z, out); return out[0]; };
}
const close = (a, b, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol * (1 + Math.abs(b)), `${a} vs ${b}`);

test('arithmetic and precedence', () => {
  close(fn('1 + 2*3')(0, 0, 0), 7);
  close(fn('-2^2')(0, 0, 0), -4);
  close(fn('2^3^2')(0, 0, 0), 512);
  close(fn('2^-1')(0, 0, 0), 0.5);
  close(fn('2**3')(0, 0, 0), 8);
  close(fn('(1+2)*(3-5)/4')(0, 0, 0), -1.5);
  close(fn('R*-Z')(2, 0, 3), -6);
  close(fn('1e-3 + .5')(0, 0, 0), 0.501);
  close(fn('pi')(0, 0, 0), Math.PI);
  close(fn('sin(φ) · R − Z')(2, 0.3, 1), 2 * Math.sin(0.3) - 1);
});

test('functions and parameters', () => {
  close(fn('a*atan2(Z, R) + sqrt(R) + exp(-Z) + log(R)', { a: 2 })(1.3, 0, 0.4),
    2 * Math.atan2(0.4, 1.3) + Math.sqrt(1.3) + Math.exp(-0.4) + Math.log(1.3));
  assert.deepEqual(freeSymbols(parse('B0*R0/R + eps*sin(N*phi)'), VARS), ['B0', 'R0', 'eps', 'N']);
  close(evaluateConstant('0.3*R0 + 1', { R0: 2 }), 1.6);
});

test('syntax errors', () => {
  for (const bad of ['', '1 +', '2 R', 'foo(1)', 'sin(1, 2)', '(1', 'sin', '1 $ 2']) {
    assert.throws(() => parse(bad), ExprError, bad);
  }
  assert.throws(() => prepare(parse('q*R'), {}, VARS), ExprError);
});

test('symbolic derivatives agree with finite differences', () => {
  const cases = [
    'R^3*sin(2*phi)*exp(-Z^2)',
    'atan2(Z, R - 1.1) * log(R) / (1 + Z^2)',
    'sqrt(R^2 + Z^2) * cos(phi)^2 + tanh(R*Z) + sinh(Z) - cosh(R)',
    'R^(Z + 2) + abs(Z - 0.2) + asin(Z/3) + acos(R/4) + atan(R*Z) + tan(phi/5)',
    'besselI(2, 3*sqrt((R-1)^2 + Z^2)) * sin(2*atan2(Z, R-1) - 5*phi)',
    'dommD(5, 2, R, Z)*sin(5*phi) + dommN(5, 1, R, Z)*cos(5*phi) + dommD(0, 3, R, Z) + dommN(3, 4, R, Z)',
  ];
  const p = [1.37, 0.41, 0.23];
  const h = 1e-5;
  for (const src of cases) {
    const tree = prepare(parse(src), {}, VARS);
    const f = fn(src);
    VARS.forEach((v, i) => {
      const df = compile([diff(tree, v)], VARS);
      const out = new Float64Array(1);
      df(...p, out);
      const hi = p.slice(), lo = p.slice();
      hi[i] += h; lo[i] -= h;
      const numeric = (f(...hi) - f(...lo)) / (2 * h);
      assert.ok(Math.abs(out[0] - numeric) < 1e-7 * (1 + Math.abs(numeric)), `${src} d/d${v}: ${out[0]} vs ${numeric}`);
    });
  }
});

test('modified Bessel functions', () => {
  close(besselI(0, 1), 1.2660658777520084);
  close(besselI(1, 1), 0.5651591039924851);
  close(besselI(2, 2.5), 1.2764661478191641, 1e-11);
  close(besselI(3, 10), 1758.3807166108532, 1e-11);
});

test('Dommaschk functions: boundary conditions at R = 1 and Laplace equation', () => {
  // D_{m,0} = (R^m + R^-m)/2 and N_{m,0} = (R^m - R^-m)/(2m)
  close(dommaschkValue('D', 5, 0, 1.2, 0.3), (1.2 ** 5 + 1.2 ** -5) / 2);
  close(dommaschkValue('N', 5, 0, 1.2, 0.3), (1.2 ** 5 - 1.2 ** -5) / 10);
  // on the cylinder R = 1:  D_{m,n} = Z^n/n!,  N_{m,n} = 0
  close(dommaschkValue('D', 4, 3, 1, 0.7), 0.7 ** 3 / 6);
  close(dommaschkValue('N', 4, 3, 1, 0.7), 0, 1e-13);

  const lap = tree => {
    const R = { t: 'sym', name: 'R' };
    const d2 = v => diff(diff(tree, v), v);
    const sum = { t: 'add', a: { t: 'add', a: d2('R'), b: { t: 'div', a: diff(tree, 'R'), b: R } },
      b: { t: 'add', a: { t: 'div', a: d2('phi'), b: { t: 'pow', a: R, b: { t: 'num', v: 2 } } }, b: d2('Z') } };
    return compile([simplify(sum)], VARS);
  };
  const out = new Float64Array(1);
  for (const [m, n] of [[5, 2], [5, 1], [5, 4], [3, 3], [1, 4], [2, 6], [0, 3], [10, 2], [1, 2]]) {
    for (const type of ['D', 'N']) {
      const src = `domm${type}(${m}, ${n}, R, Z) * cos(${m}*phi + 0.3)`;
      const tree = prepare(parse(src), {}, VARS);
      const f = lap(tree);
      for (const p of [[0.9, 0.2, 0.15], [1.25, 1.1, -0.3], [1.02, 2.0, 0.05]]) {
        f(...p, out);
        const value = fn(src)(...p);
        assert.ok(Math.abs(out[0]) < 1e-9 * (1 + Math.abs(value) * 100), `Laplacian of ${src} at ${p}: ${out[0]}`);
      }
    }
  }
});
