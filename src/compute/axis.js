// The magnetic axis: a field line that closes on itself after one toroidal turn, i.e. a fixed
// point of the one-turn Poincare map P at phi = 0.  Found with Newton's method on P(x) - x.

import { TWO_PI } from './trace.js';

function newton(tracer, R, Z, scale) {
  const p = new Float64Array(2), q = new Float64Array(2);
  const F = (r, z, out) => {
    if (!tracer.map(r, z, out)) return false;
    out[0] -= r; out[1] -= z;
    return true;
  };
  const f = new Float64Array(2);
  if (!F(R, Z, f)) return null;
  let norm = Math.hypot(f[0], f[1]);
  const delta = 1e-5 * scale;
  let jac = null;

  for (let iter = 0; iter < 40; iter++) {
    // Jacobian of F by central differences
    if (!F(R + delta, Z, p) || !F(R - delta, Z, q)) return null;
    const a = (p[0] - q[0]) / (2 * delta), c = (p[1] - q[1]) / (2 * delta);
    if (!F(R, Z + delta, p) || !F(R, Z - delta, q)) return null;
    const b = (p[0] - q[0]) / (2 * delta), d = (p[1] - q[1]) / (2 * delta);
    jac = [a, b, c, d];
    if (norm < 1e-12 * scale) break;

    const det = a * d - b * c;
    if (!(Math.abs(det) > 1e-14)) return null;
    let dR = -(d * f[0] - b * f[1]) / det;
    let dZ = -(-c * f[0] + a * f[1]) / det;
    // keep steps moderate, and halve them until the residual drops
    const len = Math.hypot(dR, dZ);
    const cap = 0.25 * scale;
    if (len > cap) { dR *= cap / len; dZ *= cap / len; }
    let improved = false;
    for (let k = 0; k < 8; k++) {
      if (F(R + dR, Z + dZ, p)) {
        const n = Math.hypot(p[0], p[1]);
        if (n < norm || n < 1e-12 * scale) {
          R += dR; Z += dZ; f[0] = p[0]; f[1] = p[1]; norm = n; improved = true;
          break;
        }
      }
      dR *= 0.5; dZ *= 0.5;
    }
    if (!improved) break;
  }
  if (!(norm < 1e-8 * scale)) return null;
  // tangent map M = I + J; its trace tells whether the fixed point is elliptic (an axis)
  const trace = 2 + jac[0] + jac[3];
  return { R, Z, residual: norm, trace };
}

/**
 * Find the magnetic axis near (R, Z). Tries Newton from the guess first and, if that fails,
 * from the best points of a coarse grid around it.
 */
export function findAxis(tracer, R, Z) {
  const scale = Math.abs(R) || 1;
  const direct = newton(tracer, R, Z, scale);
  if (direct && Math.abs(direct.trace) <= 2 + 1e-6) return direct;

  const out = new Float64Array(2);
  const candidates = [];
  for (let i = -5; i <= 5; i++) {
    for (let j = -3; j <= 3; j++) {
      const r = R + 0.06 * scale * i, z = Z + 0.06 * scale * j;
      if (tracer.map(r, z, out)) candidates.push([Math.hypot(out[0] - r, out[1] - z), r, z]);
    }
  }
  candidates.sort((u, v) => u[0] - v[0]);
  let fallback = direct;
  for (const [, r, z] of candidates.slice(0, 6)) {
    const found = newton(tracer, r, z, scale);
    if (!found) continue;
    if (Math.abs(found.trace) <= 2 + 1e-6) return found;
    fallback = fallback || found;
  }
  return fallback;
}

/**
 * The axis as a curve: R, Z and their phi-derivatives at M + 1 equally spaced angles
 * (the last equals the first), for cubic Hermite interpolation in between.
 */
export function axisCurve(tracer, axis, M = 720) {
  const tab = {
    M, h: TWO_PI / M,
    R: new Float64Array(M + 1), Z: new Float64Array(M + 1),
    dR: new Float64Array(M + 1), dZ: new Float64Array(M + 1),
  };
  const hook = tracer.onStep;
  tracer.onStep = null;
  if (!tracer.start(axis.R, axis.Z, 0)) { tracer.onStep = hook; return null; }
  for (let j = 0; j <= M; j++) {
    if (j > 0 && !tracer.advanceTo(j === M ? TWO_PI : j * tab.h)) { tracer.onStep = hook; return null; }
    tab.R[j] = tracer.R; tab.Z[j] = tracer.Z;
    tab.dR[j] = tracer.fR; tab.dZ[j] = tracer.fZ;
  }
  tracer.onStep = hook;
  // close the curve exactly
  tab.R[M] = tab.R[0]; tab.Z[M] = tab.Z[0]; tab.dR[M] = tab.dR[0]; tab.dZ[M] = tab.dZ[0];
  return tab;
}

/** Axis position at any phi in [0, 2 pi] -> out[0] = R, out[1] = Z. */
export function axisAt(tab, phi, out) {
  let u = phi / tab.h;
  let i = Math.floor(u);
  if (i < 0) i = 0; else if (i >= tab.M) i = tab.M - 1;
  const t = u - i, t2 = t * t, t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
  out[0] = h00 * tab.R[i] + h10 * tab.h * tab.dR[i] + h01 * tab.R[i + 1] + h11 * tab.h * tab.dR[i + 1];
  out[1] = h00 * tab.Z[i] + h10 * tab.h * tab.dZ[i] + h01 * tab.Z[i + 1] + h11 * tab.h * tab.dZ[i + 1];
}
