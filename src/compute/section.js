// The Poincare section: where a set of field lines crosses a plane phi = const.
//
//   startPoints()   which field lines: random points inside the last closed surface at phi = 0
//   SectionLines    follows them and records their crossings of the plane
//
// The start points are uniform in toroidal flux. Where flux surfaces exist that is the same as
// "psi uniform at random, at a random place on the surface", and it needs no magnetic coordinates:
// on a surface it does not matter where a field line starts (it covers the surface anyway), and in
// islands and chaotic regions, where it does matter, the lines are hit in proportion to the flux
// they occupy. The flow of the field carries this distribution to every other plane unchanged,
// because it conserves the toroidal flux.

import { Tracer, TWO_PI } from './trace.js';
import { mulberry32 } from '../math/random.js';

/** Is (R, Z) inside the closed polygon `ring` (n points, R and Z in turn)? */
function inside(ring, n, R, Z) {
  let odd = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const zi = ring[2 * i + 1], zj = ring[2 * j + 1];
    if ((zi > Z) !== (zj > Z) && R < ring[2 * i] + (Z - zi) / (zj - zi) * (ring[2 * j] - ring[2 * i])) odd = !odd;
  }
  return odd;
}

/**
 * How far out a point is: its distance from the axis divided by the distance from the axis to the
 * ring along the same ray. 0 on the axis, 1 on the ring.
 */
function radius(ring, n, axisR, axisZ, R, Z) {
  const dR = R - axisR, dZ = Z - axisZ;
  let farthest = 0;                              // largest t with  axis + t d  on the ring
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const aR = ring[2 * j] - axisR, aZ = ring[2 * j + 1] - axisZ;
    const eR = ring[2 * i] - ring[2 * j], eZ = ring[2 * i + 1] - ring[2 * j + 1];
    const denom = dR * eZ - dZ * eR;
    if (Math.abs(denom) < 1e-300) continue;
    const t = (aR * eZ - aZ * eR) / denom;      // along the ray
    const s = (aR * dZ - aZ * dR) / denom;      // along the edge
    if (s >= 0 && s < 1 && t > farthest) farthest = t;
  }
  return farthest > 0 ? Math.min(1 / farthest, 1) : 1;
}

/**
 * Random start points in the plane phi = 0, uniform in toroidal flux inside `ring`.
 *
 * @param ring     the last closed surface in that plane: closed polygon, n points (R, Z in turn)
 * @param axis     { R, Z } of the magnetic axis
 * @param evalB    the field: evalB(R, phi, Z, out)
 * @param count    number of points
 * @param seed     for the random numbers; a longer draw with the same seed starts with the same points
 * @param cutoff   leave out the innermost part: points with radius^2 < cutoff, which is the part
 *                 inside psi = cutoff * (largest psi), since psi grows like the radius squared
 * @returns Float64Array with R, Z and the radius (0 at the axis .. 1 at the ring) of each point
 */
export function startPoints(ring, n, axis, evalB, count, seed, cutoff = 0) {
  const b = new Float64Array(3);
  const bPhi = (R, Z) => { evalB(R, 0, Z, b); return Math.abs(b[1]); };

  let rMin = Infinity, rMax = -Infinity, zMin = Infinity, zMax = -Infinity;
  // an upper bound for |B_phi| inside the ring, from samples on it and halfway to the axis
  let bound = bPhi(axis.R, axis.Z);
  for (let i = 0; i < n; i++) {
    const R = ring[2 * i], Z = ring[2 * i + 1];
    rMin = Math.min(rMin, R); rMax = Math.max(rMax, R);
    zMin = Math.min(zMin, Z); zMax = Math.max(zMax, Z);
    bound = Math.max(bound, bPhi(R, Z), bPhi(0.5 * (R + axis.R), 0.5 * (Z + axis.Z)));
  }
  bound *= 1.05;

  // Rejection sampling: uniform in the bounding box, kept if inside the ring, outside the
  // cut-off, and then with a probability proportional to |B_phi| (flux = B_phi times area).
  const random = mulberry32(seed);
  const points = new Float64Array(3 * count);
  let found = 0;
  for (let tries = 0; found < count && tries < 2000 * count + 20000; tries++) {
    const R = rMin + random() * (rMax - rMin), Z = zMin + random() * (zMax - zMin), u = random();
    if (!inside(ring, n, R, Z)) continue;
    const rho = radius(ring, n, axis.R, axis.Z, R, Z);
    if (rho * rho < cutoff) continue;
    if (u * bound > bPhi(R, Z)) continue;
    points[3 * found] = R; points[3 * found + 1] = Z; points[3 * found + 2] = rho;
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
