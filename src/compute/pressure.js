// Surfaces of constant pressure, for field lines that close on themselves.
//
// A field line that comes back to its starting point after one turn does not trace out a surface,
// so the surface it lies on cannot be found by following it. But if the field is an equilibrium
// with pressure,
//
//     grad p = (curl B) x B ,
//
// its lines lie on the surfaces of constant p, and (curl B) x B is known from the field alone. In
// the plane phi = 0 a curve of constant p is everywhere at right angles to the in-plane part of
// grad p, so it can be followed without knowing p itself. The surface is then made of the field
// lines through that curve.

const STEPS = 720;          // steps around the curve when measuring its length
const FINE_STEPS = 2048;    // and at least this many when its points are taken
const MAX_LENGTH = 40;      // give up beyond this many times the circumference of the circle through the start
const NO_GRADIENT = 1e-9;   // |grad p| below this, times |B|^2 / (distance from the axis), counts as none
const CLOSES = 1e-5;        // the curve must return to its start within this, times that distance

/**
 * The closed curve of constant pressure through (R0, Z0) in the plane phi = 0.
 *
 * @param field  { B, force } as built by buildField()
 * @param axis   { R, Z } of the magnetic axis in that plane, which the curve goes around
 * @param n      number of points
 * @returns Float64Array of n points (R, Z in turn) at equal distances along the curve, starting at
 *          (R0, Z0) and going around counter-clockwise; or null if there is no such curve: no
 *          pressure gradient, not an equilibrium (the curve does not close), or the curve leaves
 *          the region where the field is defined.
 */
export function pressureContour(field, axis, R0, Z0, n) {
  const g = new Float64Array(3);
  const dR = R0 - axis.R, dZ = Z0 - axis.Z, r0 = Math.hypot(dR, dZ);
  if (!(r0 > 0)) return null;

  field.B(R0, 0, Z0, g);
  const threshold = NO_GRADIENT * (g[0] * g[0] + g[1] * g[1] + g[2] * g[2]) / r0;
  field.force(R0, 0, Z0, g);
  if (!(Math.hypot(g[0], g[2]) > threshold)) return null;
  // counter-clockwise around the axis
  const turn = dR * g[0] + dZ * g[2] > 0 ? 1 : -1;

  // unit tangent of the curve at (R, Z) -> t; false where there is none
  const t = new Float64Array(2);
  const tangent = (R, Z) => {
    field.force(R, 0, Z, g);
    const size = Math.hypot(g[0], g[2]);
    if (!(size > threshold)) return false;               // also catches NaN
    t[0] = -turn * g[2] / size; t[1] = turn * g[0] / size;
    return true;
  };
  // one Runge-Kutta step of length h from (R, Z) -> p; false if the curve cannot be followed
  const p = new Float64Array(2);
  const step = (R, Z, h) => {
    if (!tangent(R, Z)) return false;
    const aR = t[0], aZ = t[1];
    if (!tangent(R + 0.5 * h * aR, Z + 0.5 * h * aZ)) return false;
    const bR = t[0], bZ = t[1];
    if (!tangent(R + 0.5 * h * bR, Z + 0.5 * h * bZ)) return false;
    const cR = t[0], cZ = t[1];
    if (!tangent(R + h * cR, Z + h * cZ)) return false;
    p[0] = R + h * (aR + 2 * bR + 2 * cR + t[0]) / 6;
    p[1] = Z + h * (aZ + 2 * bZ + 2 * cZ + t[1]) / 6;
    return true;
  };
  // which side of the ray from the axis through the start: > 0 before the curve is back on it
  const side = (R, Z) => dZ * (R - axis.R) - dR * (Z - axis.Z);
  const ahead = (R, Z) => dR * (R - axis.R) + dZ * (Z - axis.Z) > 0;

  // 1. the length of the curve: walk until the starting ray is crossed again
  const h = 2 * Math.PI * r0 / STEPS;
  let R = R0, Z = Z0, length = 0, away = false;
  for (let k = 0; ; k++) {
    if (k > MAX_LENGTH * STEPS || !step(R, Z, h)) return null;
    const before = side(R, Z), after = side(p[0], p[1]);
    if (!away) {
      away = after > 0;
    } else if (before > 0 && after <= 0 && ahead(p[0], p[1])) {
      // the crossing lies in this step: find the step length that ends on the ray
      let part = h * before / (before - after);
      for (let i = 0; i < 3; i++) {
        if (!step(R, Z, part)) return null;
        const miss = side(p[0], p[1]);
        part += miss / Math.hypot(dR, dZ);                // the curve crosses the ray at right angles or nearly so
      }
      length += part;
      break;
    }
    R = p[0]; Z = p[1]; length += h;
  }

  // 2. points at equal distances along it, a few steps from one to the next
  const SUB = Math.max(1, Math.ceil(FINE_STEPS / n));
  const ring = new Float64Array(2 * n);
  const h2 = length / (n * SUB);
  R = R0; Z = Z0;
  for (let i = 0; i < n; i++) {
    ring[2 * i] = R; ring[2 * i + 1] = Z;
    for (let k = 0; k < SUB; k++) {
      if (!step(R, Z, h2)) return null;
      R = p[0]; Z = p[1];
    }
  }
  return Math.hypot(R - R0, Z - Z0) < CLOSES * r0 ? ring : null;
}

/**
 * The point near (R, Z) in the plane phi = 0 where the pressure gradient vanishes: the magnetic
 * axis of an equilibrium. Newton's method on the in-plane part of (curl B) x B.
 * Returns { R, Z } or null.
 */
export function pressureAxis(field, R, Z, scale) {
  const g = new Float64Array(3);
  const f = (r, z) => { field.force(r, 0, z, g); return [g[0], g[2]]; };
  const delta = 1e-5 * scale;
  let [fR, fZ] = f(R, Z);
  let norm = Math.hypot(fR, fZ);
  for (let iter = 0; iter < 40; iter++) {
    if (!Number.isFinite(norm)) return null;
    const pr = f(R + delta, Z), mr = f(R - delta, Z), pz = f(R, Z + delta), mz = f(R, Z - delta);
    const a = (pr[0] - mr[0]) / (2 * delta), b = (pz[0] - mz[0]) / (2 * delta);
    const c = (pr[1] - mr[1]) / (2 * delta), d = (pz[1] - mz[1]) / (2 * delta);
    const det = a * d - b * c;
    if (!(Math.abs(det) > 0)) return null;
    let sR = -(d * fR - b * fZ) / det, sZ = -(-c * fR + a * fZ) / det;
    const size = Math.hypot(sR, sZ), cap = 0.25 * scale;
    if (size > cap) { sR *= cap / size; sZ *= cap / size; }
    // halve the step until the gradient gets smaller
    let improved = false;
    for (let k = 0; k < 8; k++) {
      const [nR, nZ] = f(R + sR, Z + sZ), n = Math.hypot(nR, nZ);
      if (n < norm) { R += sR; Z += sZ; fR = nR; fZ = nZ; norm = n; improved = true; break; }
      sR *= 0.5; sZ *= 0.5;
    }
    if (!improved || Math.hypot(sR, sZ) < 1e-13 * scale) break;
  }
  // at the axis the gradient is zero and grows in proportion to the distance from it
  const [pR, pZ] = f(R + 100 * delta, Z);
  return norm < 1e-6 * Math.hypot(pR, pZ) ? { R, Z } : null;
}
