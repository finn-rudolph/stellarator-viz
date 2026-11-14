// From what the panel holds (coordinate system, input mode, formulas, parameter values)
// to a function that returns the magnetic field in cylindrical components.

import { parse, prepare, freeSymbols, S, ExprError } from '../math/expr.js';
import { diff } from '../math/diff.js';
import { compile } from '../math/compile.js';

export const COORDS = {
  cyl: { vars: ['R', 'phi', 'Z'], labels: ['R', 'φ', 'Z'] },
  cart: { vars: ['x', 'y', 'z'], labels: ['x', 'y', 'z'] },
};

// mode -> number of formulas
export const MODES = { B: 3, phi: 1, A: 3 };

/**
 * Check the formulas without building anything expensive.
 * Returns { params: [free names in order of appearance], errors: [message or null per formula] }.
 */
export function analyze(spec) {
  const vars = COORDS[spec.coords].vars;
  const params = [];
  const errors = [];
  for (let i = 0; i < MODES[spec.mode]; i++) {
    try {
      const tree = parse(spec.formulas[i] ?? '');
      for (const name of freeSymbols(tree, vars)) if (!params.includes(name)) params.push(name);
      errors.push(null);
    } catch (e) {
      errors.push(e.message);
    }
  }
  return { params, errors };
}

/** Field components as syntax trees in the chosen coordinate system. */
function componentTrees(spec) {
  const { vars } = COORDS[spec.coords];
  const trees = [];
  for (let i = 0; i < MODES[spec.mode]; i++) {
    try {
      trees.push(prepare(parse(spec.formulas[i] ?? ''), spec.params, vars));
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

  // curl of the vector potential
  const [A1, A2, A3] = trees;
  if (spec.coords === 'cart') {
    return [
      S.sub(d(A3, 'y'), d(A2, 'z')),
      S.sub(d(A1, 'z'), d(A3, 'x')),
      S.sub(d(A2, 'x'), d(A1, 'y')),
    ];
  }
  const R = { t: 'sym', name: 'R' };
  return [
    S.sub(S.div(d(A3, 'phi'), R), d(A2, 'Z')),                         // B_R
    S.sub(d(A1, 'Z'), d(A3, 'R')),                                     // B_phi
    S.sub(S.add(S.div(A2, R), d(A2, 'R')), S.div(d(A1, 'phi'), R)),    // B_Z
  ];
}

/**
 * Build the field. Returns
 *   B(R, phi, Z, out)   writes (B_R, B_phi, B_Z) into out[0..2]
 *   divB(R, phi, Z)     divergence of B (exact derivative of the formulas)
 */
export function buildField(spec) {
  const { vars } = COORDS[spec.coords];
  const comps = componentTrees(spec);
  const raw = compile(comps, vars);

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
    };
  }

  const tmp = new Float64Array(3);
  return {
    B(R, phi, Z, out) {
      const c = Math.cos(phi), s = Math.sin(phi);
      raw(R * c, R * s, Z, tmp);
      out[0] = tmp[0] * c + tmp[1] * s;
      out[1] = -tmp[0] * s + tmp[1] * c;
      out[2] = tmp[2];
    },
    divB(R, phi, Z) {
      divergence()(R * Math.cos(phi), R * Math.sin(phi), Z, scratch);
      return scratch[0];
    },
  };
}
