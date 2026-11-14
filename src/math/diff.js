// Symbolic differentiation on the syntax tree (used for B = grad Phi and B = curl A).

import { S, num, dependsOn, ExprError } from './expr.js';

const call = (fn, ...args) => S.call(fn, args);
const sq = a => S.pow(a, num(2));

/** d(tree)/d(name), simplified. The tree must already be `prepare`d. */
export function diff(n, v) {
  switch (n.t) {
    case 'num': return num(0);
    case 'sym': return num(n.name === v ? 1 : 0);
    case 'neg': return S.neg(diff(n.a, v));
    case 'add': return S.add(diff(n.a, v), diff(n.b, v));
    case 'sub': return S.sub(diff(n.a, v), diff(n.b, v));
    case 'mul': return S.add(S.mul(diff(n.a, v), n.b), S.mul(n.a, diff(n.b, v)));
    case 'div': {
      const da = diff(n.a, v), db = diff(n.b, v);
      return S.sub(S.div(da, n.b), S.div(S.mul(n.a, db), sq(n.b)));
    }
    case 'pow': {
      const da = diff(n.a, v);
      if (!dependsOn(n.b, v)) {
        // d(a^c) = c a^(c-1) a'
        return S.mul(S.mul(n.b, S.pow(n.a, S.sub(n.b, num(1)))), da);
      }
      // d(a^b) = a^b (b' ln a + b a'/a)
      const db = diff(n.b, v);
      return S.mul(n, S.add(S.mul(db, call('log', n.a)), S.div(S.mul(n.b, da), n.a)));
    }
    case 'call': return diffCall(n, v);
  }
  throw new ExprError('Cannot differentiate this expression');
}

function diffCall(n, v) {
  const [u, w] = n.args;
  const chain = outer => S.mul(outer, diff(u, v));
  switch (n.fn) {
    case 'sin': return chain(call('cos', u));
    case 'cos': return chain(S.neg(call('sin', u)));
    case 'tan': return chain(S.div(num(1), sq(call('cos', u))));
    case 'asin': return chain(S.div(num(1), call('sqrt', S.sub(num(1), sq(u)))));
    case 'acos': return chain(S.neg(S.div(num(1), call('sqrt', S.sub(num(1), sq(u))))));
    case 'atan': return chain(S.div(num(1), S.add(num(1), sq(u))));
    case 'sinh': return chain(call('cosh', u));
    case 'cosh': return chain(call('sinh', u));
    case 'tanh': return chain(S.sub(num(1), sq(n)));
    case 'exp': return chain(n);
    case 'log': case 'ln': return chain(S.div(num(1), u));
    case 'sqrt': return chain(S.div(num(0.5), n));
    case 'abs': return chain(call('sign', u));
    case 'sign': return num(0);
    case 'atan2': {
      // atan2(y, x): (x y' - y x') / (x^2 + y^2), with u = y and w = x
      const dy = diff(u, v), dx = diff(w, v);
      return S.div(S.sub(S.mul(w, dy), S.mul(u, dx)), S.add(sq(u), sq(w)));
    }
    case 'besselI': {
      // I_n'(x) = (I_{n-1}(x) + I_{n+1}(x)) / 2; here u = n (a constant) and w = x
      if (dependsOn(u, v)) throw new ExprError('besselI(n, x): the order n must be a constant');
      const lower = call('besselI', S.sub(u, num(1)), w);
      const upper = call('besselI', S.add(u, num(1)), w);
      return S.mul(S.mul(num(0.5), S.add(lower, upper)), diff(w, v));
    }
  }
  throw new ExprError(`Cannot differentiate ${n.fn}()`);
}
