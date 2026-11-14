// Turn syntax trees into one fast JavaScript function.
//
// Every sub-expression becomes a local constant, and identical sub-expressions share one
// constant, which matters for symbolic derivatives (they repeat the same pieces many times).

import { ExprError, CONSTANTS } from './expr.js';
import { besselI } from './special.js';

const HELPERS = { besselI };

const MATH = {
  sin: 'Math.sin', cos: 'Math.cos', tan: 'Math.tan', asin: 'Math.asin', acos: 'Math.acos',
  atan: 'Math.atan', atan2: 'Math.atan2', sinh: 'Math.sinh', cosh: 'Math.cosh', tanh: 'Math.tanh',
  exp: 'Math.exp', log: 'Math.log', ln: 'Math.log', sqrt: 'Math.sqrt', abs: 'Math.abs',
  sign: 'Math.sign', besselI: 'H.besselI',
};

function literal(v) {
  if (!Number.isFinite(v)) throw new ExprError('The formula contains a non-finite constant');
  const s = String(v);
  return v < 0 || Object.is(v, -0) ? `(${s})` : s;
}

/**
 * compile(trees, vars) -> function(v0, v1, ..., out)
 * Evaluates all trees at once and writes the results into out[0], out[1], ...
 * The trees may only contain numbers and the names in `vars`.
 */
export function compile(trees, vars) {
  const lines = [];
  const known = new Map();

  const temp = code => {
    let name = known.get(code);
    if (!name) {
      name = 't' + known.size;
      known.set(code, name);
      lines.push(`const ${name}=${code};`);
    }
    return name;
  };

  function gen(n) {
    switch (n.t) {
      case 'num': return literal(n.v);
      case 'sym': {
        const i = vars.indexOf(n.name);
        if (i >= 0) return 'v' + i;
        if (n.name in CONSTANTS) return literal(CONSTANTS[n.name]);
        throw new ExprError(`Unknown name "${n.name}"`);
      }
      case 'neg': return temp(`-${gen(n.a)}`);
      case 'add': return temp(`${gen(n.a)}+${gen(n.b)}`);
      case 'sub': return temp(`${gen(n.a)}-${gen(n.b)}`);
      case 'mul': return temp(`${gen(n.a)}*${gen(n.b)}`);
      case 'div': return temp(`${gen(n.a)}/${gen(n.b)}`);
      case 'pow': return genPow(n);
      case 'call': {
        const f = MATH[n.fn];
        if (!f) throw new ExprError(`${n.fn}() cannot be evaluated here`);
        return temp(`${f}(${n.args.map(gen).join(',')})`);
      }
    }
    throw new ExprError('Bad syntax tree');
  }

  function genPow(n) {
    const a = gen(n.a);
    if (n.b.t === 'num') {
      const e = n.b.v;
      if (e === 0.5) return temp(`Math.sqrt(${a})`);
      if (e === -0.5) return temp(`1/Math.sqrt(${a})`);
      if (e === 0) return '1';
      if (Number.isInteger(e) && Math.abs(e) <= 64) {
        // repeated squaring, sharing the squares between all powers of the same base
        const k = Math.abs(e);
        let result = null, square = a;
        for (let bit = k; bit > 0; bit >>= 1) {
          if (bit & 1) result = result === null ? square : temp(`${result}*${square}`);
          if (bit > 1) square = temp(`${square}*${square}`);
        }
        return e > 0 ? result : temp(`1/${result}`);
      }
    }
    return temp(`Math.pow(${a},${gen(n.b)})`);
  }

  const results = trees.map(gen);
  const args = vars.map((_, i) => 'v' + i).concat('out').join(',');
  const body = lines.join('\n') + '\n' + results.map((r, i) => `out[${i}]=${r};`).join('\n');
  const factory = new Function('H', `"use strict";return function(${args}){\n${body}\n};`);
  return factory(HELPERS);
}
