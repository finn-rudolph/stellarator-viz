// The Poincare section: where a set of field lines crosses a plane phi = const.
//
//   FluxMap         the flux label psi at every point of the plane phi = 0, inside the last closed
//                   surface and some way outside it
//   startPoints()   which field lines: random points at phi = 0 with psi up to a chosen value
//   SectionLines    follows them and records their crossings of the plane
//
// The start points are uniform in toroidal flux. Where flux surfaces exist that is the same as
// "psi uniform at random, at a random place on the surface", and it needs no magnetic coordinates:
// on a surface it does not matter where a field line starts (it covers the surface anyway), and in
// islands and chaotic regions, where it does matter, the lines are hit in proportion to the flux
// they occupy. The flow of the field carries this distribution to every other plane unchanged,
// because it conserves the toroidal flux.

import { Tracer, TWO_PI } from './trace.js';
import { fluxLabel } from './flux.js';
import { mulberry32 } from '../math/random.js';

const ANGLES = 720;          // rays from the axis on which the cross-sections are tabulated
const OUTER_STEP = 0.01;     // step in the scale factor of the table of psi outside the last closed surface
const OUTER_POINTS = 128;    // points of the scaled cross-section when its flux is computed

/**
 * Where a closed curve around (aR, aZ) crosses each of ANGLES rays from that point: the distance of
 * the farthest crossing, per ray (the curve need not be convex, only go around the point once).
 */
function rayDistances(ring, n, aR, aZ, out) {
  const h = TWO_PI / ANGLES;
  out.fill(0);
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const pR = ring[2 * j] - aR, pZ = ring[2 * j + 1] - aZ;
    const eR = ring[2 * i] - aR - pR, eZ = ring[2 * i + 1] - aZ - pZ;
    const a = Math.atan2(pZ, pR);
    let d = Math.atan2(pZ + eZ, pR + eR) - a;
    if (d > Math.PI) d -= TWO_PI; else if (d < -Math.PI) d += TWO_PI;
    const first = Math.ceil(Math.min(a, a + d) / h), last = Math.floor(Math.max(a, a + d) / h);
    for (let k = first; k <= last; k++) {
      const c = Math.cos(k * h), s = Math.sin(k * h);
      // P + t E on the ray in the direction (c, s): its cross product with (c, s) vanishes
      const denom = eR * s - eZ * c;
      if (Math.abs(denom) < 1e-300) continue;
      const t = Math.min(Math.max(-(pR * s - pZ * c) / denom, 0), 1);
      const dist = (pR + t * eR) * c + (pZ + t * eZ) * s;
      const slot = ((k % ANGLES) + ANGLES) % ANGLES;
      if (dist > out[slot]) out[slot] = dist;
    }
  }
  // a ray that fell between two edges (it cannot, but rounding): take its neighbour's value
  for (let k = 0; k < ANGLES; k++) if (!(out[k] > 0)) out[k] = out[(k + ANGLES - 1) % ANGLES];
}

/**
 * The flux label psi = Psi_T / 2 pi at any point of the plane phi = 0.
 *
 * Inside the last closed surface it is interpolated between the cross-sections of the surfaces that
 * the scan found: along each ray from the magnetic axis, sqrt(psi) is linear in the distance from
 * one cross-section to the next (and from the axis to the first). On those surfaces it is exact.
 *
 * Outside there are no flux surfaces, and psi is defined instead as the flux through the
 * cross-section of the last closed surface, scaled up about the axis until it passes through the
 * point. That joins on at the last closed surface and grows outwards. It is tabulated out to
 * `limit` times the psi of the last closed surface, or less if the scaled cross-section would leave
 * the region where field lines can be followed.
 */
export class FluxMap {
  /**
   * @param axis      { R, Z } of the magnetic axis
   * @param surfaces  the surfaces the scan found, from the axis outwards (psi increasing):
   *                  [{ psi, cross }] with cross its cross-section at phi = 0 (closed curve, R, Z in
   *                  turn, an even number of points equally spaced in the curve parameter). The last
   *                  is the last closed surface.
   * @param evalB     the field: evalB(R, phi, Z, out)
   * @param options   { limit: largest psi as a multiple of that of the last closed surface,
   *                    box: { Rmin, Rmax, Zmin, Zmax } that the scaled cross-section has to stay in }
   */
  constructor(axis, surfaces, evalB, { limit, box }) {
    this.aR = axis.R; this.aZ = axis.Z;
    const K = this.count = surfaces.length;
    this.q = Float64Array.from(surfaces, p => Math.sqrt(p.psi));
    this.dist = new Float64Array(K * ANGLES);
    const row = new Float64Array(ANGLES);
    for (let k = 0; k < K; k++) {
      const { cross } = surfaces[k];
      rayDistances(cross, cross.length / 2, axis.R, axis.Z, row);
      // nested surfaces: every ray meets them in order (rounding aside)
      if (k > 0) for (let j = 0; j < ANGLES; j++) row[j] = Math.max(row[j], this.dist[(k - 1) * ANGLES + j] * (1 + 1e-12));
      this.dist.set(row, k * ANGLES);
    }
    const edge = this.psiEdge = surfaces[K - 1].psi;

    // Outside: psi of the cross-section of the last closed surface scaled by rho, rho = 1, 1 + step, ...
    const cross = surfaces[K - 1].cross, n = cross.length / 2;
    const every = Math.max(1, Math.floor(n / OUTER_POINTS));
    const m = Math.floor(n / every) & ~1;
    const scaled = new Float64Array(2 * m);
    const scale = rho => {
      for (let i = 0; i < m; i++) {
        scaled[2 * i] = axis.R + rho * (cross[2 * i * every] - axis.R);
        scaled[2 * i + 1] = axis.Z + rho * (cross[2 * i * every + 1] - axis.Z);
      }
      return scaled;
    };
    const fits = ring => {
      for (let i = 0; i < m; i++) {
        const R = ring[2 * i], Z = ring[2 * i + 1];
        if (!(R > box.Rmin && R < box.Rmax && Z > box.Zmin && Z < box.Zmax)) return false;
      }
      return true;
    };
    const flux0 = fluxLabel(evalB, scale(1), m, axis.R, axis.Z);
    const outer = [Math.sqrt(edge)];
    let top = edge;
    for (let i = 1; top < limit * edge && i < 1000; i++) {
      const ring = scale(1 + i * OUTER_STEP);
      if (!fits(ring)) break;
      top = edge + fluxLabel(evalB, ring, m, axis.R, axis.Z) - flux0;
      outer.push(Math.sqrt(Math.max(top, edge)));
    }
    this.outer = Float64Array.from(outer);
    this.top = Math.min(top, limit * edge);
    /** The largest psi, as a multiple of the psi of the last closed surface. */
    this.limit = this.top / edge;
    this.rhoTop = this.scaleFor(this.top);

    // For drawing random points: a box around everything up to the largest psi, and an upper bound
    // for |B_phi| in it, from the scaled cross-section, the axis and a grid inside
    const b = new Float64Array(3);
    const bPhi = (R, Z) => { evalB(R, 0, Z, b); return Math.abs(b[1]); };
    const ring = scale(this.rhoTop);
    let rMin = Infinity, rMax = -Infinity, zMin = Infinity, zMax = -Infinity, bound = bPhi(axis.R, axis.Z);
    for (let i = 0; i < m; i++) {
      const R = ring[2 * i], Z = ring[2 * i + 1];
      rMin = Math.min(rMin, R); rMax = Math.max(rMax, R);
      zMin = Math.min(zMin, Z); zMax = Math.max(zMax, Z);
      bound = Math.max(bound, bPhi(R, Z));
    }
    const pad = 0.01 * Math.max(rMax - rMin, zMax - zMin);
    this.box = { rMin: Math.max(rMin - pad, box.Rmin), rMax: rMax + pad, zMin: zMin - pad, zMax: zMax + pad };
    const G = 40;
    for (let i = 0; i <= G; i++) {
      for (let j = 0; j <= G; j++) {
        const R = rMin + (rMax - rMin) * i / G, Z = zMin + (zMax - zMin) * j / G;
        if (this.psiAt(R, Z) <= this.top) bound = Math.max(bound, bPhi(R, Z));
      }
    }
    this.bound = 1.05 * bound;
  }

  /** psi at (R, Z) in the plane phi = 0; beyond the table it grows like the distance squared. */
  psiAt(R, Z) {
    const dR = R - this.aR, dZ = Z - this.aZ;
    const d = Math.hypot(dR, dZ);
    let x = Math.atan2(dZ, dR) * (ANGLES / TWO_PI);
    if (x < 0) x += ANGLES;
    const j0 = Math.min(Math.floor(x), ANGLES - 1), j1 = (j0 + 1) % ANGLES, f = x - j0;
    const { dist, q } = this;
    const at = k => (1 - f) * dist[k * ANGLES + j0] + f * dist[k * ANGLES + j1];

    const K = this.count, dEdge = at(K - 1);
    let s;                                   // sqrt(psi)
    if (d >= dEdge) {
      const { outer } = this;
      const y = (d / dEdge - 1) / OUTER_STEP;
      const i = Math.min(Math.floor(y), outer.length - 2);
      s = i < 0 ? outer[0] * d / dEdge : outer[i] + (y - i) * (outer[i + 1] - outer[i]);
    } else {
      const d0 = at(0);
      if (d <= d0) s = q[0] * d / d0;
      else {
        let lo = 0, hi = K - 1;                // at(lo) <= d < at(hi)
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (at(mid) <= d) lo = mid; else hi = mid; }
        const dLo = at(lo), dHi = at(hi);
        s = q[lo] + (q[hi] - q[lo]) * (d - dLo) / (dHi - dLo);
      }
    }
    return s * s;
  }

  /**
   * How many times the size of the cross-section of the last closed surface the region psi <= psiMax
   * is (1 for psiMax up to the last closed surface).
   */
  scaleFor(psiMax) {
    const { outer } = this;
    const s = Math.sqrt(psiMax);
    if (!(s > outer[0])) return 1;
    for (let i = 1; i < outer.length; i++) {
      if (s <= outer[i]) return 1 + OUTER_STEP * (i - 1 + (s - outer[i - 1]) / (outer[i] - outer[i - 1]));
    }
    return 1 + OUTER_STEP * (outer.length - 1);
  }
}

/**
 * Random start points in the plane phi = 0, uniform in toroidal flux where psi <= psiMax.
 *
 * The points are drawn from the box of the largest region the map allows, whatever psiMax is, so the
 * same seed always tries the same points: a larger psiMax keeps the points of a smaller one and adds
 * more between them.
 *
 * @param map      FluxMap of the field
 * @param evalB    the field: evalB(R, phi, Z, out)
 * @param count    number of points
 * @param seed     for the random numbers; a longer draw with the same seed starts with the same points
 * @param psiMax   the largest psi (Wb); no more than map.top is used
 * @param cutoff   leave out the innermost part: psi below this fraction of psiMax, or of the psi of the
 *                 last closed surface if psiMax is larger
 * @returns Float64Array with R, Z and psi as a multiple of the psi of the last closed surface, per point
 */
export function startPoints(map, evalB, count, seed, psiMax, cutoff = 0) {
  const b = new Float64Array(3);
  const top = Math.min(psiMax, map.top);
  const edge = map.psiEdge;
  const least = cutoff * Math.min(top, edge);
  const { rMin, rMax, zMin, zMax } = map.box, { bound } = map;

  // Rejection sampling: uniform in the box, kept if psi is in range, and then with a probability
  // proportional to |B_phi| (flux = B_phi times area).
  const random = mulberry32(seed);
  const points = new Float64Array(3 * count);
  let found = 0;
  for (let tries = 0; found < count && tries < 5000 * count + 20000; tries++) {
    const R = rMin + random() * (rMax - rMin), Z = zMin + random() * (zMax - zMin), u = random();
    const psi = map.psiAt(R, Z);
    if (psi > top || psi < least) continue;
    evalB(R, 0, Z, b);
    if (u * bound > Math.abs(b[1])) continue;
    points[3 * found] = R; points[3 * found + 1] = Z; points[3 * found + 2] = psi / edge;
    found++;
  }
  return found < count ? points.slice(0, 3 * found) : points;
}

/**
 * A set of field lines and their crossings of the plane phi = phi0.
 *
 * A line starts in the plane phi = 0. Its first crossing is where it reaches phi0, the next ones
 * follow after one toroidal turn each. Lines are followed independently and in any order, a few
 * crossings at a time, so that a picture of all of them can build up evenly.
 */
export class SectionLines {
  /**
   * @param evalB    the field: evalB(R, phi, Z, out)
   * @param options  for the integrator: rtol, atol, hmax and the box { Rmin, Rmax, Zmin, Zmax } (see Tracer)
   * @param phi0     the plane, 0 <= phi0 < 2 pi
   */
  constructor(evalB, options, phi0) {
    this.evalB = evalB;
    this.options = options;
    this.phi0 = phi0;
    this.lines = new Map();        // index -> { tracer, R, Z, done, lost }
  }

  /** Add the field line through (R, Z) in the plane phi = 0, under a number of the caller's choice. */
  add(index, R, Z) {
    if (!this.lines.has(index)) this.lines.set(index, { tracer: new Tracer(this.evalB, this.options), R, Z, done: 0, lost: false });
  }

  has(index) { return this.lines.has(index); }

  /** Crossings found so far for a line. */
  done(index) { return this.lines.get(index).done; }

  /** Has the line left the region where it can be followed? It gets no more crossings then. */
  lost(index) { return this.lines.get(index).lost; }

  /**
   * Follow a line until it has `count` crossings in all. The new ones are written to `out` as
   * R, Z pairs from position `offset` on. Returns how many were written (fewer if the line is lost).
   */
  advance(index, count, out, offset = 0) {
    const line = this.lines.get(index);
    const { tracer } = line;
    const { phi0 } = this;
    let written = 0;
    while (line.done < count && !line.lost) {
      // phi stays within [0, 2 pi], as everywhere else: go to the end of the turn, start the next
      let ok;
      if (line.done === 0) ok = tracer.start(line.R, line.Z, 0) && tracer.advanceTo(phi0);
      else {
        ok = tracer.advanceTo(TWO_PI);
        if (ok) { tracer.rebase(); ok = tracer.advanceTo(phi0); }
      }
      if (!ok) { line.lost = true; break; }
      out[offset + 2 * written] = tracer.R;
      out[offset + 2 * written + 1] = tracer.Z;
      written++;
      line.done++;
    }
    return written;
  }
}
