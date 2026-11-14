// From a traced field line that lies on a flux surface to a triangle mesh and field lines.
//
// Each cross-section is first reconstructed on a fine grid in (theta*, phi): theta* is the
// straight-field-line angle (see scan.js) and phi the toroidal angle. The crossing of turn k with
// the plane phi_j has theta* = 2 pi frac(iota (k + j/M)), so every plane sees the same points in
// the same cyclic order, only shifted, and the grid closes on itself exactly after one toroidal
// turn. In this grid field lines are the straight lines  theta* = theta*_0 + iota phi.
//
// Equal steps in theta* can be very unequal steps in space (points crowd together near the
// X-points of neighbouring island chains), so the mesh itself takes points at equal arc length
// along each cross-section, starting from the curve theta* = 0.

import { TWO_PI } from './trace.js';
import { axisAt } from './axis.js';
import { resampleCurve } from './curve.js';

const frac = x => x - Math.floor(x);

/**
 * @param ctx   { field, axisTab, tracer }
 * @param p     result of probe() with plane samples (p.orbit.planes) and kind 'surface'
 * @param opts  { nTheta, nFine, nLines, lineTurns }
 */
export function buildSurface(ctx, p, opts) {
  const { orbit, cls } = p;
  const M = orbit.M, NT = opts.nTheta, iota = cls.iota;
  const evalB = ctx.field.B;
  const b = new Float64Array(3);

  // ---- cross-sections: fine and uniform in theta*, then NT points at equal arc length ----
  const NF = opts.nFine;
  const fine = new Float64Array(2 * NF * M);        // ring j starts at 2 * NF * j
  const rz = new Float64Array(2 * NT * M);          // ring j starts at 2 * NT * j
  const cum = new Float64Array(NF + 1);
  const arcLengths = ring => {
    for (let i = 0; i < NF; i++) {
      const k = (i + 1) % NF;
      cum[i + 1] = cum[i] + Math.hypot(fine[ring + 2 * k] - fine[ring + 2 * i], fine[ring + 2 * k + 1] - fine[ring + 2 * i + 1]);
    }
  };
  // point on fine ring j at fractional index f (Catmull-Rom) -> out[0] = R, out[1] = Z
  const pt = new Float64Array(2);
  const onRing = (ring, f) => {
    const fl = Math.floor(f), t = f - fl;
    const i1 = ((fl % NF) + NF) % NF, i0 = (i1 + NF - 1) % NF, i2 = (i1 + 1) % NF, i3 = (i1 + 2) % NF;
    const t2 = t * t, t3 = t2 * t;
    const w0 = -0.5 * t3 + t2 - 0.5 * t, w1 = 1.5 * t3 - 2.5 * t2 + 1;
    const w2 = -1.5 * t3 + 2 * t2 + 0.5 * t, w3 = 0.5 * t3 - 0.5 * t2;
    pt[0] = w0 * fine[ring + 2 * i0] + w1 * fine[ring + 2 * i1] + w2 * fine[ring + 2 * i2] + w3 * fine[ring + 2 * i3];
    pt[1] = w0 * fine[ring + 2 * i0 + 1] + w1 * fine[ring + 2 * i1 + 1] + w2 * fine[ring + 2 * i2 + 1] + w3 * fine[ring + 2 * i3 + 1];
  };
  // fractional index on the fine ring at a given arc length (uses the current `cum`)
  let cursor = 0;
  const indexAtLength = target => {
    while (cursor < NF - 1 && cum[cursor + 1] < target) cursor++;
    return cursor + (target - cum[cursor]) / (cum[cursor + 1] - cum[cursor] || 1);
  };
  for (let j = 0; j < M; j++) {
    const ring = 2 * NF * j;
    resampleCurve(orbit.planes, 2 * M, 2 * j, cls.order, cls.ts, cls.n, NF, -iota * j / M, fine, ring);
    arcLengths(ring);
    cursor = 0;
    for (let i = 0; i < NT; i++) {
      onRing(ring, indexAtLength(i / NT * cum[NF]));
      rz[2 * (NT * j + i)] = pt[0];
      rz[2 * (NT * j + i) + 1] = pt[1];
    }
  }

  // ---- vertices, field strength ----------------------------------------------------------
  const nv = NT * M;
  const positions = new Float32Array(3 * nv);
  const bmag = new Float32Array(nv);
  let bMin = Infinity, bMax = -Infinity, bSum = 0, rMax = 0, zMax = 0;
  for (let j = 0; j < M; j++) {
    const phi = TWO_PI * j / M, c = Math.cos(phi), s = Math.sin(phi);
    for (let i = 0; i < NT; i++) {
      const v = j * NT + i;
      const R = rz[2 * v], Z = rz[2 * v + 1];
      positions[3 * v] = R * c; positions[3 * v + 1] = R * s; positions[3 * v + 2] = Z;
      evalB(R, phi, Z, b);
      const mag = Math.hypot(b[0], b[1], b[2]);
      bmag[v] = mag;
      bSum += mag;
      if (mag < bMin) bMin = mag;
      if (mag > bMax) bMax = mag;
      if (R > rMax) rMax = R;
      if (Math.abs(Z) > zMax) zMax = Math.abs(Z);
    }
  }
  const bMean = bSum / nv;

  // ---- normals: cross product of the two grid tangents, pointing away from the axis -----
  const normals = new Float32Array(3 * nv);
  const ax = new Float64Array(2);
  let outward = 0;
  for (let j = 0; j < M; j++) {
    const jp = (j + 1) % M, jm = (j + M - 1) % M;
    const phi = TWO_PI * j / M;
    axisAt(ctx.axisTab, phi, ax);
    const axX = ax[0] * Math.cos(phi), axY = ax[0] * Math.sin(phi), axZ = ax[1];
    for (let i = 0; i < NT; i++) {
      const ip = (i + 1) % NT, im = (i + NT - 1) % NT;
      const v = j * NT + i;
      const a = 3 * (j * NT + ip), c = 3 * (j * NT + im), d = 3 * (jp * NT + i), e = 3 * (jm * NT + i);
      const tx = positions[a] - positions[c], ty = positions[a + 1] - positions[c + 1], tz = positions[a + 2] - positions[c + 2];
      const px = positions[d] - positions[e], py = positions[d + 1] - positions[e + 1], pz = positions[d + 2] - positions[e + 2];
      let nx = ty * pz - tz * py, ny = tz * px - tx * pz, nz = tx * py - ty * px;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      normals[3 * v] = nx; normals[3 * v + 1] = ny; normals[3 * v + 2] = nz;
      outward += nx * (positions[3 * v] - axX) + ny * (positions[3 * v + 1] - axY) + nz * (positions[3 * v + 2] - axZ);
    }
  }
  if (outward < 0) for (let k = 0; k < normals.length; k++) normals[k] = -normals[k];

  // ---- field lines -----------------------------------------------------------------------
  // seeds: evenly spaced by arc length along the cross-section at phi = 0
  const NL = opts.nLines;
  const seeds = new Float64Array(NL);               // theta* / 2 pi of each seed
  arcLengths(0);
  cursor = 0;
  for (let l = 0; l < NL; l++) seeds[l] = indexAtLength((l + 0.5) / NL * cum[NF]) / NF;

  const NP = Math.max(2, Math.round(M * opts.lineTurns)) + 1;      // points per line
  const linePositions = new Float32Array(3 * NL * NP);
  const lineTau = new Float32Array(NL * NP);
  for (let l = 0; l < NL; l++) {
    let tau = 0, px = 0, py = 0, pz = 0, pB = 0;
    for (let q = 0; q < NP; q++) {
      const j = q % M;
      const phi = TWO_PI * j / M;
      onRing(2 * NF * j, frac(seeds[l] + iota * q / M) * NF);
      const R = pt[0], Z = pt[1];
      const x = R * Math.cos(phi), y = R * Math.sin(phi);
      evalB(R, phi, Z, b);
      const mag = Math.hypot(b[0], b[1], b[2]);
      // tau: path length weighted with 1/|B|, so that a dash moving at constant d(tau)/dt
      // travels at a speed proportional to |B|
      if (q > 0) tau += Math.hypot(x - px, y - py, Z - pz) * bMean / (0.5 * (mag + pB));
      const o = l * NP + q;
      linePositions[3 * o] = x; linePositions[3 * o + 1] = y; linePositions[3 * o + 2] = Z;
      lineTau[o] = tau;
      px = x; py = y; pz = Z; pB = mag;
    }
  }

  return {
    nTheta: NT, nPhi: M,
    positions, normals, bmag,
    bMin, bMax, bMean, rMax, zMax,
    lines: { count: NL, points: NP, positions: linePositions, tau: lineTau, direction: ctx.tracer.sign || 1 },
  };
}
