// Field-line integration with the toroidal angle phi as the independent variable:
//
//     dR/dphi = R B_R / B_phi,     dZ/dphi = R B_Z / B_phi
//
// Adaptive Dormand-Prince 5(4) with dense output (Hairer's DOPRI5), specialised to the
// two unknowns (R, Z) and written without allocations in the inner loop.

const A21 = 1 / 5,
  A31 = 3 / 40, A32 = 9 / 40,
  A41 = 44 / 45, A42 = -56 / 15, A43 = 32 / 9,
  A51 = 19372 / 6561, A52 = -25360 / 2187, A53 = 64448 / 6561, A54 = -212 / 729,
  A61 = 9017 / 3168, A62 = -355 / 33, A63 = 46732 / 5247, A64 = 49 / 176, A65 = -5103 / 18656,
  A71 = 35 / 384, A73 = 500 / 1113, A74 = 125 / 192, A75 = -2187 / 6784, A76 = 11 / 84;
const C2 = 1 / 5, C3 = 3 / 10, C4 = 4 / 5, C5 = 8 / 9;
const E1 = 71 / 57600, E3 = -71 / 16695, E4 = 71 / 1920, E5 = -17253 / 339200, E6 = 22 / 525, E7 = -1 / 40;
const D1 = -12715105075 / 11282082432, D3 = 87487479700 / 32700410799, D4 = -10690763975 / 1880347072,
  D5 = 701980252875 / 199316789632, D6 = -1453857185 / 822651844, D7 = 69997945 / 29380423;

export const TWO_PI = 2 * Math.PI;

export class Tracer {
  /**
   * @param evalB  function (R, phi, Z, out) writing (B_R, B_phi, B_Z) into out
   * @param opts   rtol, atol, hmax, and the box { Rmin, Rmax, Zmin, Zmax } a field line must stay in
   */
  constructor(evalB, opts = {}) {
    this.evalB = evalB;
    this.rtol = opts.rtol ?? 1e-9;
    this.atol = opts.atol ?? 1e-12;
    this.hmax = opts.hmax ?? 0.2;
    this.Rmin = opts.Rmin ?? 1e-6;
    this.Rmax = opts.Rmax ?? Infinity;
    this.Zmin = opts.Zmin ?? -Infinity;
    this.Zmax = opts.Zmax ?? Infinity;
    this.b = new Float64Array(3);
    this.evals = 0;
    this.onStep = null;        // called as onStep(phiOld, phiNew) after every accepted step
    this.R = 0; this.Z = 0; this.phi = 0;
    this.h = 0.02;
    this.sign = 0;             // sign of B_phi at the start; it must not change
    this.fR = 0; this.fZ = 0;  // derivative at the current point (first stage of the next step)
    // dense-output coefficients of the last accepted step
    this.phiOld = 0; this.hOld = 0;
    this.cR = new Float64Array(5); this.cZ = new Float64Array(5);
    this.dR = 0; this.dZ = 0;  // scratch for _f
  }

  /** Field-line derivative at (phi, R, Z) -> this.dR, this.dZ. Returns false where it is not usable. */
  _f(phi, R, Z) {
    if (!(R > this.Rmin)) return false;
    const b = this.b;
    this.evalB(R, phi, Z, b);
    this.evals++;
    const bphi = b[1];
    if (!(bphi * this.sign > 0)) return false;       // also catches NaN
    const s = R / bphi;
    this.dR = s * b[0];
    this.dZ = s * b[2];
    return Number.isFinite(this.dR) && Number.isFinite(this.dZ);
  }

  /** Put the tracer at a start point. Returns false if the field cannot be followed from there. */
  start(R, Z, phi = 0) {
    this.R = R; this.Z = Z; this.phi = phi;
    this.h = Math.min(0.02, this.hmax);
    this.hOld = 0;
    if (!(R > this.Rmin)) return false;
    this.evalB(R, phi, Z, this.b);
    this.evals++;
    this.sign = Math.sign(this.b[1]);
    if (!this.sign) return false;
    if (!this._f(phi, R, Z)) return false;
    this.fR = this.dR; this.fZ = this.dZ;
    return true;
  }

  /** After a full turn: phi -> phi - 2 pi (the field is periodic, so nothing else changes). */
  rebase() { this.phi -= TWO_PI; }

  /** Integrate up to exactly phiEnd. Returns false if the field line is lost on the way. */
  advanceTo(phiEnd) {
    const { rtol, atol } = this;
    while (true) {
      const remaining = phiEnd - this.phi;
      if (remaining <= 1e-14) { this.phi = phiEnd; return true; }
      let h = Math.min(this.h, this.hmax);
      let last = false;
      if (h >= remaining * (1 - 1e-12)) { h = remaining; last = true; }

      const x = this.phi, R = this.R, Z = this.Z;
      const k1R = this.fR, k1Z = this.fZ;
      let ok = true;
      let k2R, k2Z, k3R, k3Z, k4R, k4Z, k5R, k5Z, k6R, k6Z, k7R, k7Z, Rn, Zn;

      ok = this._f(x + C2 * h, R + h * A21 * k1R, Z + h * A21 * k1Z);
      if (ok) {
        k2R = this.dR; k2Z = this.dZ;
        ok = this._f(x + C3 * h, R + h * (A31 * k1R + A32 * k2R), Z + h * (A31 * k1Z + A32 * k2Z));
      }
      if (ok) {
        k3R = this.dR; k3Z = this.dZ;
        ok = this._f(x + C4 * h, R + h * (A41 * k1R + A42 * k2R + A43 * k3R),
          Z + h * (A41 * k1Z + A42 * k2Z + A43 * k3Z));
      }
      if (ok) {
        k4R = this.dR; k4Z = this.dZ;
        ok = this._f(x + C5 * h, R + h * (A51 * k1R + A52 * k2R + A53 * k3R + A54 * k4R),
          Z + h * (A51 * k1Z + A52 * k2Z + A53 * k3Z + A54 * k4Z));
      }
      if (ok) {
        k5R = this.dR; k5Z = this.dZ;
        ok = this._f(x + h, R + h * (A61 * k1R + A62 * k2R + A63 * k3R + A64 * k4R + A65 * k5R),
          Z + h * (A61 * k1Z + A62 * k2Z + A63 * k3Z + A64 * k4Z + A65 * k5Z));
      }
      if (ok) {
        k6R = this.dR; k6Z = this.dZ;
        Rn = R + h * (A71 * k1R + A73 * k3R + A74 * k4R + A75 * k5R + A76 * k6R);
        Zn = Z + h * (A71 * k1Z + A73 * k3Z + A74 * k4Z + A75 * k5Z + A76 * k6Z);
        ok = this._f(x + h, Rn, Zn);
      }
      if (!ok) {
        // a stage left the region where the field is usable: retry with a smaller step
        this.h = h * 0.25;
        if (this.h < 1e-9) return false;
        continue;
      }
      k7R = this.dR; k7Z = this.dZ;

      const eR = h * (E1 * k1R + E3 * k3R + E4 * k4R + E5 * k5R + E6 * k6R + E7 * k7R);
      const eZ = h * (E1 * k1Z + E3 * k3Z + E4 * k4Z + E5 * k5Z + E6 * k6Z + E7 * k7Z);
      const sR = atol + rtol * Math.max(Math.abs(R), Math.abs(Rn));
      const sZ = atol + rtol * Math.max(Math.abs(Z), Math.abs(Zn));
      const err = Math.sqrt(0.5 * ((eR / sR) * (eR / sR) + (eZ / sZ) * (eZ / sZ)));

      if (!(err <= 1)) {
        this.h = h * Math.max(0.2, 0.9 * Math.pow(err, -0.2));
        if (!(this.h > 1e-9)) return false;
        continue;
      }

      // accepted: dense output, then move on
      const cR = this.cR, cZ = this.cZ;
      const dRy = Rn - R, dZy = Zn - Z;
      const bR = h * k1R - dRy, bZ = h * k1Z - dZy;
      cR[0] = R; cR[1] = dRy; cR[2] = bR; cR[3] = dRy - h * k7R - bR;
      cR[4] = h * (D1 * k1R + D3 * k3R + D4 * k4R + D5 * k5R + D6 * k6R + D7 * k7R);
      cZ[0] = Z; cZ[1] = dZy; cZ[2] = bZ; cZ[3] = dZy - h * k7Z - bZ;
      cZ[4] = h * (D1 * k1Z + D3 * k3Z + D4 * k4Z + D5 * k5Z + D6 * k6Z + D7 * k7Z);
      this.phiOld = x; this.hOld = h;

      this.R = Rn; this.Z = Zn;
      this.phi = last ? phiEnd : x + h;
      this.fR = k7R; this.fZ = k7Z;
      if (!last) this.h = h * Math.min(5, Math.max(0.2, 0.9 * Math.pow(Math.max(err, 1e-10), -0.2)));

      if (Rn > this.Rmax || Zn < this.Zmin || Zn > this.Zmax) return false;
      if (this.onStep) this.onStep(x, this.phi);
    }
  }

  /** Position at a phi inside the last accepted step -> out[0] = R, out[1] = Z. */
  dense(phi, out) {
    const t = (phi - this.phiOld) / this.hOld;
    const t1 = 1 - t;
    const cR = this.cR, cZ = this.cZ;
    out[0] = cR[0] + t * (cR[1] + t1 * (cR[2] + t * (cR[3] + t1 * cR[4])));
    out[1] = cZ[0] + t * (cZ[1] + t1 * (cZ[2] + t * (cZ[3] + t1 * cZ[4])));
  }

  /** One-turn Poincare map: follow the field line from (R, Z) at phi = 0 once around. */
  map(R, Z, out) {
    const hook = this.onStep;
    this.onStep = null;
    const ok = this.start(R, Z, 0) && this.advanceTo(TWO_PI);
    this.onStep = hook;
    out[0] = this.R; out[1] = this.Z;
    return ok;
  }
}
