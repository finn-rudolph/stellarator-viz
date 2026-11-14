// From what the panel holds (coordinate system, input mode, formulas, definitions, parameter
// values) to a function that returns the magnetic field in cylindrical components.

import { parse, prepare, freeSymbols, substitute, S, ExprError, FUNCS, CONSTANTS } from '../math/expr.js';
import { diff } from '../math/diff.js';
import { compile } from '../math/compile.js';

export const COORDS = {
  cyl: { vars: ['R', 'phi', 'Z'], labels: ['R', 'φ', 'Z'] },
  cart: { vars: ['x', 'y', 'z'], labels: ['x', 'y', 'z'] },
};

// mode -> number of formulas
export const MODES = { B: 3, phi: 1, A: 3 };

const NAME = /^\s*([A-Za-z_][A-Za-z_0-9]*)\s*=(.*)$/;

/**
 * Auxiliary definitions as they are typed: one "name = formula" per line (or separated by ";").
 * A definition may use coordinates, parameters and other definitions, in any order.
 *
 * Returns { trees: Map name -> parsed formula, names: all names that are being defined, error:
 * the first problem as a message, or null }. Lines with a problem are left out of `trees`.
 */
export function parseDefinitions(text, vars) {
  const trees = new Map(), names = [];
  let error = null;
  (text || '').split(/[\n;]/).forEach((line, i) => {
    if (!line.trim()) return;
    const fail = message => { error ||= `Line ${i + 1}: ${message}`; };
    const m = NAME.exec(line);
    if (!m) return fail('expected  name = formula');
    const name = m[1];
    if (vars.includes(name)) return fail(`"${name}" is a coordinate`);
    if (name in CONSTANTS || name in FUNCS) return fail(`"${name}" is built in`);
    if (names.includes(name)) return fail(`"${name}" is defined twice`);
    names.push(name);
    try { trees.set(name, parse(m[2])); } catch (e) { fail(`${name}: ${e.message}`); }
  });
  return { trees, names, error };
}

/**
 * A function that replaces defined names in a formula by their definitions, all the way down.
 * A definition that leads back to itself is reported through onCycle(message) and left as a name.
 */
function expander(trees, onCycle) {
  const done = new Map(), open = [];
  const expand = tree => substitute(tree, name => {
    if (!trees.has(name)) return null;
    if (!done.has(name)) {
      if (open.includes(name)) { onCycle(`"${name}" is defined in terms of itself`); return null; }
      open.push(name);
      done.set(name, expand(trees.get(name)));
      open.pop();
    }
    return done.get(name);
  });
  return expand;
}

/**
 * Check the formulas without building anything expensive.
 * Returns { params: [free names in order of appearance], errors: [message or null per formula],
 * definitions: message or null }.
 */
export function analyze(spec) {
  const vars = COORDS[spec.coords].vars;
  const defs = parseDefinitions(spec.definitions, vars);
  let definitions = defs.error;
  const expand = expander(defs.trees, message => { definitions ||= message; });
  const params = [];
  const errors = [];
  for (let i = 0; i < MODES[spec.mode]; i++) {
    let tree;
    try {
      tree = parse(spec.formulas[i] ?? '');
      errors.push(null);
    } catch (e) {
      errors.push(e.message);
      continue;
    }
    // a name that is being defined is never a parameter, even while its definition is incomplete
    for (const name of freeSymbols(expand(tree), vars)) {
      if (!params.includes(name) && !defs.names.includes(name)) params.push(name);
    }
  }
  return { params, errors, definitions };
}

/** Field components as syntax trees in the chosen coordinate system. */
function componentTrees(spec) {
  const { vars } = COORDS[spec.coords];
  const defs = parseDefinitions(spec.definitions, vars);
  const inDefinitions = message => Object.assign(new ExprError(message), { formula: 'definitions' });
  if (defs.error) throw inDefinitions(defs.error);
  const expand = expander(defs.trees, message => { throw inDefinitions(message); });
  const trees = [];
  for (let i = 0; i < MODES[spec.mode]; i++) {
    let tree;
    try {
      tree = parse(spec.formulas[i] ?? '');
    } catch (e) {
      if (e instanceof ExprError) e.formula = i;
      throw e;
    }
    tree = expand(tree);
    try {
      trees.push(prepare(tree, spec.params, vars));
    } catch (e) {
      if (e instanceof ExprError) e.formula = i;
      throw e;
    }
  }
  const d = (tree, v) => diff(tree, v);

  if (spec.mode === 'B') return trees;

  if (spec.mode === 'phi') {
    const P = trees[0];
    if (spec.coords === 'cart') return [d(P, 'x'), d(P, 'y'), d(P, 'z')];
    // grad in cylindrical coordinates: (dP/dR, (1/R) dP/dphi, dP/dZ)
    return [d(P, 'R'), S.div(d(P, 'phi'), { t: 'sym', name: 'R' }), d(P, 'Z')];
  }

  return curl(trees, spec.coords);          // of the vector potential
}

/** Curl of a vector field given by its three components as syntax trees, in the same coordinates. */
function curl([A1, A2, A3], coords) {
  const d = (tree, v) => diff(tree, v);
  if (coords === 'cart') {
    return [
      S.sub(d(A3, 'y'), d(A2, 'z')),
      S.sub(d(A1, 'z'), d(A3, 'x')),
      S.sub(d(A2, 'x'), d(A1, 'y')),
    ];
  }
  const R = { t: 'sym', name: 'R' };
  return [
    S.sub(S.div(d(A3, 'phi'), R), d(A2, 'Z')),                         // R component
    S.sub(d(A1, 'Z'), d(A3, 'R')),                                     // phi component
    S.sub(S.add(S.div(A2, R), d(A2, 'R')), S.div(d(A1, 'phi'), R)),    // Z component
  ];
}

/**
 * Build the field. Returns
 *   B(R, phi, Z, out)       writes (B_R, B_phi, B_Z) into out[0..2]
 *   divB(R, phi, Z)         divergence of B (exact derivative of the formulas)
 *   force(R, phi, Z, out)   writes the cylindrical components of (curl B) x B into out[0..2]. In an
 *                           equilibrium this is the pressure gradient.
 */
export function buildField(spec) {
  const { vars } = COORDS[spec.coords];
  const comps = componentTrees(spec);
  const raw = compile(comps, vars);

  let forceRaw = null;
  const force = () => {
    if (!forceRaw) {
      const [J1, J2, J3] = curl(comps, spec.coords), [B1, B2, B3] = comps;
      forceRaw = compile([
        S.sub(S.mul(J2, B3), S.mul(J3, B2)),
        S.sub(S.mul(J3, B1), S.mul(J1, B3)),
        S.sub(S.mul(J1, B2), S.mul(J2, B1)),
      ], vars);
    }
    return forceRaw;
  };

  let divRaw = null;
  const divergence = () => {
    if (!divRaw) {
      let tree;
      if (spec.coords === 'cart') {
        tree = S.add(S.add(diff(comps[0], 'x'), diff(comps[1], 'y')), diff(comps[2], 'z'));
      } else {
        const R = { t: 'sym', name: 'R' };
        tree = S.add(
          S.add(S.div(comps[0], R), diff(comps[0], 'R')),
          S.add(S.div(diff(comps[1], 'phi'), R), diff(comps[2], 'Z')));
      }
      divRaw = compile([tree], vars);
    }
    return divRaw;
  };
  const scratch = new Float64Array(1);

  if (spec.coords === 'cyl') {
    return {
      B: raw,
      divB(R, phi, Z) { divergence()(R, phi, Z, scratch); return scratch[0]; },
      force(R, phi, Z, out) { force()(R, phi, Z, out); },
    };
  }

  // Cartesian formulas: evaluate at (x, y, z) and turn the vector into cylindrical components
  const tmp = new Float64Array(3);
  const cylindrical = f => (R, phi, Z, out) => {
    const c = Math.cos(phi), s = Math.sin(phi);
    f(R * c, R * s, Z, tmp);
    out[0] = tmp[0] * c + tmp[1] * s;
    out[1] = -tmp[0] * s + tmp[1] * c;
    out[2] = tmp[2];
  };
  let forceCyl = null;
  return {
    B: cylindrical(raw),
    force(R, phi, Z, out) { (forceCyl ||= cylindrical(force()))(R, phi, Z, out); },
    divB(R, phi, Z) {
      divergence()(R * Math.cos(phi), R * Math.sin(phi), Z, scratch);
      return scratch[0];
    },
  };
}
