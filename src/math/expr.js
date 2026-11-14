// Formula language for magnetic fields: tokenizer, parser, syntax tree and simplification.
//
//   expr  := term (('+' | '-') term)*
//   term  := unary (('*' | '/') unary)*
//   unary := ('-' | '+') unary | power
//   power := atom (('^' | '**') unary)?
//   atom  := number | name | name '(' expr (',' expr)* ')' | '(' expr ')'
//
// Only the functions listed in FUNCS can be called. Every other name is either a coordinate,
// the constant pi, or a free parameter (which the control panel turns into a slider).

import { besselI, dommaschkTerms } from './special.js';

export class ExprError extends Error {
  constructor(message, pos = -1) { super(message); this.name = 'ExprError'; this.pos = pos; }
}

export const FUNCS = {
  sin: { n: 1, f: Math.sin }, cos: { n: 1, f: Math.cos }, tan: { n: 1, f: Math.tan },
  asin: { n: 1, f: Math.asin }, acos: { n: 1, f: Math.acos }, atan: { n: 1, f: Math.atan },
  atan2: { n: 2, f: Math.atan2 },
  sinh: { n: 1, f: Math.sinh }, cosh: { n: 1, f: Math.cosh }, tanh: { n: 1, f: Math.tanh },
  exp: { n: 1, f: Math.exp }, log: { n: 1, f: Math.log }, ln: { n: 1, f: Math.log },
  sqrt: { n: 1, f: Math.sqrt }, abs: { n: 1, f: Math.abs }, sign: { n: 1, f: Math.sign },
  besselI: { n: 2, f: besselI },
  // Dommaschk's D_{m,n}(R,Z) and N_{m,n}(R,Z): dommD(m, n, R, Z). Expanded into polynomials
  // in R, ln R and Z before anything else happens, so m and n must be numbers.
  dommD: { n: 4, macro: 'D' }, dommN: { n: 4, macro: 'N' },
};

export const CONSTANTS = { pi: Math.PI };

// ---- syntax tree -------------------------------------------------------------------------

export const num = v => ({ t: 'num', v });
export const sym = name => ({ t: 'sym', name });
const isNum = (n, v) => n.t === 'num' && (v === undefined || n.v === v);

/** Constructors that simplify locally (their arguments are assumed to be simplified already). */
export const S = {
  neg(a) {
    if (a.t === 'num') return num(-a.v);
    if (a.t === 'neg') return a.a;
    return { t: 'neg', a };
  },
  add(a, b) {
    if (a.t === 'num' && b.t === 'num') return num(a.v + b.v);
    if (isNum(a, 0)) return b;
    if (isNum(b, 0)) return a;
    if (b.t === 'neg') return S.sub(a, b.a);
    if (a.t === 'neg') return S.sub(b, a.a);
    return { t: 'add', a, b };
  },
  sub(a, b) {
    if (a.t === 'num' && b.t === 'num') return num(a.v - b.v);
    if (isNum(b, 0)) return a;
    if (isNum(a, 0)) return S.neg(b);
    if (b.t === 'neg') return S.add(a, b.a);
    return { t: 'sub', a, b };
  },
  mul(a, b) {
    if (a.t === 'num' && b.t === 'num') return num(a.v * b.v);
    if (isNum(a, 0) || isNum(b, 0)) return num(0);
    if (isNum(a, 1)) return b;
    if (isNum(b, 1)) return a;
    if (isNum(a, -1)) return S.neg(b);
    if (isNum(b, -1)) return S.neg(a);
    if (a.t === 'neg') return S.neg(S.mul(a.a, b));
    if (b.t === 'neg') return S.neg(S.mul(a, b.a));
    return { t: 'mul', a, b };
  },
  div(a, b) {
    if (a.t === 'num' && b.t === 'num' && b.v !== 0) return num(a.v / b.v);
    if (isNum(a, 0)) return num(0);
    if (isNum(b, 1)) return a;
    if (isNum(b, -1)) return S.neg(a);
    if (a.t === 'neg') return S.neg(S.div(a.a, b));
    if (b.t === 'neg') return S.neg(S.div(a, b.a));
    return { t: 'div', a, b };
  },
  pow(a, b) {
    if (a.t === 'num' && b.t === 'num') {
      const v = Math.pow(a.v, b.v);
      if (Number.isFinite(v)) return num(v);
    }
    if (isNum(b, 0)) return num(1);
    if (isNum(b, 1)) return a;
    if (isNum(a, 1)) return num(1);
    return { t: 'pow', a, b };
  },
  call(fn, args) {
    const def = FUNCS[fn];
    if (def && def.f && args.every(a => a.t === 'num')) {
      const v = def.f(...args.map(a => a.v));
      if (Number.isFinite(v)) return num(v);
    }
    return { t: 'call', fn, args };
  },
};

/** Rebuild a tree bottom-up through the simplifying constructors. */
export function simplify(n) {
  switch (n.t) {
    case 'num': case 'sym': return n;
    case 'neg': return S.neg(simplify(n.a));
    case 'call': return S.call(n.fn, n.args.map(simplify));
    default: return S[n.t](simplify(n.a), simplify(n.b));
  }
}

// ---- tokenizer ---------------------------------------------------------------------------

const NUMBER = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const NAME = /^[A-Za-z_][A-Za-z_0-9]*/;

function tokenize(src) {
  const text = src
    .replace(/[φϕ]/g, ' phi ').replace(/π/g, ' pi ')
    .replace(/[·×]/g, '*').replace(/[−–]/g, '-');
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) { i++; continue; }
    const rest = text.slice(i);
    let m;
    if ((m = NUMBER.exec(rest))) {
      tokens.push({ type: 'num', v: parseFloat(m[0]), pos: i });
      i += m[0].length;
    } else if ((m = NAME.exec(rest))) {
      tokens.push({ type: 'name', v: m[0], pos: i });
      i += m[0].length;
    } else if (rest.startsWith('**')) {
      tokens.push({ type: 'op', v: '^', pos: i });
      i += 2;
    } else if ('+-*/^(),'.includes(ch)) {
      tokens.push({ type: 'op', v: ch, pos: i });
      i++;
    } else {
      throw new ExprError(`Unexpected character "${ch}"`, i);
    }
  }
  tokens.push({ type: 'end', v: 'end of formula', pos: text.length });
  return tokens;
}

// ---- parser ------------------------------------------------------------------------------

/** Parse a formula into a syntax tree. Throws ExprError on bad input. */
export function parse(src) {
  if (!src || !src.trim()) throw new ExprError('The formula is empty');
  const tokens = tokenize(src);
  let k = 0;
  const peek = () => tokens[k];
  const isOp = v => tokens[k].type === 'op' && tokens[k].v === v;
  const expect = v => {
    if (!isOp(v)) throw new ExprError(`Expected "${v}" but found ${describe(peek())}`, peek().pos);
    k++;
  };
  const describe = t => (t.type === 'end' ? 'the end of the formula' : `"${t.v}"`);

  function expr() {
    let a = term();
    while (isOp('+') || isOp('-')) {
      const op = tokens[k++].v;
      const b = term();
      a = { t: op === '+' ? 'add' : 'sub', a, b };
    }
    return a;
  }
  function term() {
    let a = unary();
    while (isOp('*') || isOp('/')) {
      const op = tokens[k++].v;
      const b = unary();
      a = { t: op === '*' ? 'mul' : 'div', a, b };
    }
    return a;
  }
  function unary() {
    if (isOp('-')) { k++; return { t: 'neg', a: unary() }; }
    if (isOp('+')) { k++; return unary(); }
    return power();
  }
  function power() {
    const base = atom();
    if (isOp('^')) { k++; return { t: 'pow', a: base, b: unary() }; }
    return base;
  }
  function atom() {
    const tok = peek();
    if (tok.type === 'num') { k++; return num(tok.v); }
    if (tok.type === 'name') {
      k++;
      if (isOp('(')) {
        const def = FUNCS[tok.v];
        if (!def) throw new ExprError(`Unknown function "${tok.v}"`, tok.pos);
        k++;
        const args = [];
        if (!isOp(')')) {
          args.push(expr());
          while (isOp(',')) { k++; args.push(expr()); }
        }
        expect(')');
        if (args.length !== def.n) {
          throw new ExprError(`${tok.v}() takes ${def.n} argument${def.n > 1 ? 's' : ''}, got ${args.length}`, tok.pos);
        }
        return { t: 'call', fn: tok.v, args };
      }
      if (FUNCS[tok.v]) throw new ExprError(`"${tok.v}" is a function and needs arguments`, tok.pos);
      return sym(tok.v);
    }
    if (isOp('(')) { k++; const e = expr(); expect(')'); return e; }
    throw new ExprError(`Unexpected ${describe(tok)}`, tok.pos);
  }

  const tree = expr();
  if (peek().type !== 'end') throw new ExprError(`Unexpected ${describe(peek())}`, peek().pos);
  return tree;
}

// ---- tree utilities ----------------------------------------------------------------------

function walk(n, fn) {
  fn(n);
  if (n.t === 'num' || n.t === 'sym') return;
  if (n.t === 'neg') return walk(n.a, fn);
  if (n.t === 'call') { n.args.forEach(a => walk(a, fn)); return; }
  walk(n.a, fn); walk(n.b, fn);
}

/** Names used in the tree that are neither coordinates nor built-in constants, in order of appearance. */
export function freeSymbols(tree, coords = []) {
  const out = [];
  walk(tree, n => {
    if (n.t === 'sym' && !coords.includes(n.name) && !(n.name in CONSTANTS) && !out.includes(n.name)) {
      out.push(n.name);
    }
  });
  return out;
}

export function dependsOn(n, name) {
  let found = false;
  walk(n, m => { if (m.t === 'sym' && m.name === name) found = true; });
  return found;
}

function mapTree(n, fn) {
  switch (n.t) {
    case 'num': return n;
    case 'sym': return fn(n);
    case 'neg': return { t: 'neg', a: mapTree(n.a, fn) };
    case 'call': return { t: 'call', fn: n.fn, args: n.args.map(a => mapTree(a, fn)) };
    default: return { t: n.t, a: mapTree(n.a, fn), b: mapTree(n.b, fn) };
  }
}

/** Put trees in the place of names: lookup(name) gives the tree, or nothing to keep the name. */
export function substitute(tree, lookup) {
  return mapTree(tree, s => lookup(s.name) || s);
}

/** Replace D_{m,n} / N_{m,n} calls by explicit polynomials in R, ln R and Z. */
function expandMacros(n) {
  switch (n.t) {
    case 'num': case 'sym': return n;
    case 'neg': return S.neg(expandMacros(n.a));
    case 'call': {
      const args = n.args.map(expandMacros);
      const def = FUNCS[n.fn];
      if (!def.macro) return S.call(n.fn, args);
      const [m, order, R, Z] = args;
      if (m.t !== 'num' || order.t !== 'num') {
        throw new ExprError(`${n.fn}(m, n, R, Z): m and n must be numbers`);
      }
      const mi = Math.round(m.v), ni = Math.round(order.v);
      if (mi < 0 || ni < 0 || mi > 60 || ni > 24) {
        throw new ExprError(`${n.fn}(m, n, R, Z): need 0 <= m <= 60 and 0 <= n <= 24`);
      }
      const lnR = S.call('log', [R]);
      let sum = num(0);
      for (const t of dommaschkTerms(def.macro, mi, ni)) {
        let term = num(t.c);
        if (t.p !== 0) term = S.mul(term, S.pow(R, num(t.p)));
        if (t.q !== 0) term = S.mul(term, lnR);
        if (t.j !== 0) term = S.mul(term, S.pow(Z, num(t.j)));
        sum = S.add(sum, term);
      }
      return sum;
    }
    default: return S[n.t](expandMacros(n.a), expandMacros(n.b));
  }
}

/**
 * Turn a parsed formula into a tree that only contains coordinates and numbers:
 * parameters are replaced by their values, constants folded, Dommaschk functions expanded.
 */
export function prepare(tree, params = {}, coords = []) {
  const replaced = mapTree(tree, s => {
    if (coords.includes(s.name)) return s;
    if (s.name in CONSTANTS) return num(CONSTANTS[s.name]);
    if (s.name in params) {
      const v = Number(params[s.name]);
      if (!Number.isFinite(v)) throw new ExprError(`Parameter "${s.name}" has no numeric value`);
      return num(v);
    }
    throw new ExprError(`Unknown name "${s.name}"`);
  });
  return expandMacros(simplify(replaced));
}

/** Evaluate a formula that contains only parameters and constants (e.g. "0.3*R0"). */
export function evaluateConstant(src, params = {}) {
  const tree = prepare(parse(src), params, []);
  if (tree.t !== 'num') throw new ExprError('The expression does not reduce to a number');
  return tree.v;
}
