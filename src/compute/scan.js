// Following one field line for many turns, deciding whether it lies on a flux surface, and
// scanning start points from the magnetic axis outwards to build the table  psi <-> start point.

import { TWO_PI } from './trace.js';
import { axisAt } from './axis.js';
import { fluxLabel } from './flux.js';
import { resampleCurve } from './curve.js';
import { pressureContour } from './pressure.js';

const frac = x => x - Math.floor(x);

/**
 * Follow the field line through (R0, Z0) at phi = 0 for `turns` toroidal turns.
 *
 * Returns
 *   ok      false if the line left the box or reached a point where B_phi vanishes
 *   turns   completed turns
 *   pts     crossings of the plane phi = 0: (R, Z) for turn 0..turns
 *   wind    poloidal angle around the magnetic axis, accumulated continuously, at each crossing
 *   planes  if opts.planes = M > 0: (R, Z) at phi = 2 pi j / M for every turn, index (turn * M + j)
 */
export function traceOrbit(ctx, R0, Z0, turns, opts = {}) {
  const { tracer, axisTab } = ctx;
  const M = opts.planes | 0;
  const pts = new Float64Array(2 * (turns + 1));
  const wind = new Float64Array(turns + 1);
  const planes = M ? new Float64Array(2 * M * turns) : null;
  const result = { ok: false, turns: 0, pts, wind, planes, M };

  // Integration errors make a field line drift slowly across surfaces, which shifts its phase
  // theta* by an amount that grows with the square of the number of turns. Tightening the
  // tolerance accordingly keeps that phase error the same for every trace length.
  const { rtol, atol } = tracer;
  const tighten = Math.min(1, (200 / turns) ** 2);
  tracer.rtol = Math.max(rtol * tighten, 1e-13);
  tracer.atol = Math.max(atol * tighten, 1e-15 * Math.abs(R0));
  const restore = () => { tracer.rtol = rtol; tracer.atol = atol; };

  if (!tracer.start(R0, Z0, 0)) { restore(); return result; }

  const ax = new Float64Array(2), pt = new Float64Array(2);
  const angleAt = (phi, R, Z) => { axisAt(axisTab, phi, ax); return Math.atan2(Z - ax[1], R - ax[0]); };
  let angle = 0;
  let prev = angleAt(0, R0, Z0);
  const accumulate = a => {
    let d = a - prev;
    if (d > Math.PI) d -= TWO_PI; else if (d < -Math.PI) d += TWO_PI;
    angle += d;
    prev = a;
  };

  let turn = 0, nextPlane = 1;
  const hPlane = M ? TWO_PI / M : 0;
  const saved = tracer.onStep;
  tracer.onStep = (x0, x1) => {
    const xm = 0.5 * (x0 + x1);
    tracer.dense(xm, pt);
    accumulate(angleAt(xm, pt[0], pt[1]));
    accumulate(angleAt(x1, tracer.R, tracer.Z));
    if (planes) {
      while (nextPlane < M && nextPlane * hPlane <= x1) {
        tracer.dense(nextPlane * hPlane, pt);
        const o = 2 * (turn * M + nextPlane);
        planes[o] = pt[0]; planes[o + 1] = pt[1];
        nextPlane++;
      }
    }
  };

  pts[0] = R0; pts[1] = Z0;
  let ok = true;
  for (turn = 0; turn < turns; turn++) {
    if (planes) { planes[2 * turn * M] = tracer.R; planes[2 * turn * M + 1] = tracer.Z; }
    nextPlane = 1;
    if (!tracer.advanceTo(TWO_PI)) { ok = false; break; }
    tracer.rebase();
    pts[2 * (turn + 1)] = tracer.R; pts[2 * (turn + 1) + 1] = tracer.Z;
    wind[turn + 1] = angle;
  }
  tracer.onStep = saved;
  restore();
  result.ok = ok;
  result.turns = turn;
  return result;
}

/** Weighted Birkhoff average of the winding per turn over turns a..b: converges much faster than a plain mean. */
function rotationNumber(wind, a, b) {
  const n = b - a;
  let sw = 0, s = 0;
  for (let k = 0; k < n; k++) {
    const u = (k + 1) / (n + 1);
    const w = Math.exp(-1 / (u * (1 - u)));
    sw += w;
    s += w * (wind[a + k + 1] - wind[a + k]);
  }
  return s / (sw * TWO_PI);
}

// Sort the crossings by frac(k iota) and measure the resulting closed polygon:
//   length     its total length (shortest when the order is right)
//   cost       mean square of each point's distance from the straight line between its two
//              neighbours, taken at the matching parameter value and relative to the neighbours'
//              distance (small only if the parameter values frac(k iota) are right as well)
// Points whose neighbours are closer together than `resolution` (in the parameter) are left out
// of the cost, and get dev = -1: at that scale the positions along the curve are no more
// accurate than the integration itself.
const KEY = 8192, TSCALE = 2 ** 39;
const measure = { length: 0, cost: 0, resolved: 0 };

function orderCrossings(pts, n, iota, keys, dev, resolution) {
  for (let k = 0; k < n; k++) keys[k] = Math.floor(frac(k * iota) * TSCALE) * KEY + k;
  keys.subarray(0, n).sort();
  let cost = 0, length = 0, resolved = 0;
  let pi = keys[n - 2] % KEY, pj = keys[n - 1] % KEY;
  let ti = Math.floor(keys[n - 2] / KEY) / TSCALE - 1, tj = Math.floor(keys[n - 1] / KEY) / TSCALE - 1;
  for (let a = 0; a < n; a++) {
    const pk = keys[a] % KEY;
    const tk = Math.floor(keys[a] / KEY) / TSCALE;
    // (pi, pj, pk) are consecutive; the deviation belongs to the middle one, at sorted position a - 1
    let d = -1;
    if (tk - ti >= resolution) {
      const w = (tj - ti) / (tk - ti);
      const cx = pts[2 * pk] - pts[2 * pi], cz = pts[2 * pk + 1] - pts[2 * pi + 1];
      const dx = pts[2 * pj] - (pts[2 * pi] + w * cx), dz = pts[2 * pj + 1] - (pts[2 * pi + 1] + w * cz);
      const chord = Math.hypot(cx, cz);
      d = chord > 0 ? Math.min(Math.hypot(dx, dz) / chord, 4) : 1;
      cost += d * d;
      resolved++;
    }
    dev[(a + n - 1) % n] = d;
    length += Math.hypot(pts[2 * pk] - pts[2 * pj], pts[2 * pk + 1] - pts[2 * pj + 1]);
    pi = pj; pj = pk; ti = tj; tj = tk;
  }
  measure.length = length;
  measure.cost = resolved ? cost / resolved : 0;
  measure.resolved = resolved;
}

/**
 * Decide what a traced field line is.
 *
 * On a flux surface the crossings x_k of the plane phi = 0 satisfy  theta*(x_k) = theta*_0 + 2 pi k iota,
 * where theta* is the straight-field-line angle. So sorting the crossings by frac(k iota) puts them
 * in order around the cross-section, whatever its shape. If the sorted points do not form a smooth
 * closed curve around the axis, the line is not on a surface (islands or chaos); if they leave big
 * holes, the line has not gone around often enough (iota close to a low-order rational).
 *
 * The winding average gives iota to a few digits. Close to a rational that is not enough to sort
 * points that lie almost on top of each other, so iota is refined geometrically: among nearby
 * values, take the one whose sorted polygon is shortest and smoothest.
 *
 * Returns { kind: 'surface' | 'unfilled' | 'rough', iota, gap, roughness, and the interpolation nodes:
 * n, order[a] = index of the crossing at sorted position a, ts[a] = its angle theta-star divided by 2 pi }.
 */
export function classify(orbit, cfg, axis) {
  const n = orbit.turns;                // use crossings 0..n-1 (those that have plane samples)
  const { pts, wind } = orbit;
  const half = n >> 1;
  const iota0 = rotationNumber(wind, 0, n);
  const drift = Math.abs(rotationNumber(wind, 0, half) - rotationNumber(wind, half, n));

  const keys = new Float64Array(n), dev = new Float64Array(n);
  const minSpacing = 0.2 / n;           // smallest parameter difference that is taken at face value

  // Refine iota coarse to fine. With m points the right ordering is only found if iota is known
  // to about 1/m^2, so start with the first 128 crossings and a search window given by the
  // uncertainty of the winding average, then double the number of points, each time searching
  // only around the previous best value.
  let iota = iota0;
  let halfWindow = Math.min(Math.max(8 * drift, 1e-6), 2e-3);
  let step = 0, best = Infinity, shortest = Infinity;
  const score = () => measure.length / shortest + measure.cost;
  for (let m = Math.min(n, 128); ; m = Math.min(n, 2 * m)) {
    step = 0.25 / (m * m);
    const count = Math.min(Math.ceil(halfWindow / step), 300);
    step = halfWindow / count;
    const centre = iota;
    const lengths = new Float64Array(2 * count + 1), costs = new Float64Array(2 * count + 1);
    shortest = Infinity;
    for (let i = 0; i <= 2 * count; i++) {
      orderCrossings(pts, m, centre + (i - count) * step, keys, dev, 0.4 / m);
      lengths[i] = measure.length; costs[i] = measure.cost;
      if (measure.length < shortest) shortest = measure.length;
    }
    // shortest polygon first, smoothness as the tie-break
    best = Infinity;
    for (let i = 0; i <= 2 * count; i++) {
      const f = lengths[i] / shortest + costs[i];
      if (f < best) { best = f; iota = centre + (i - count) * step; }
    }
    if (m === n) break;
    halfWindow = 2 * step;
  }
  for (let round = 0; round < 6; round++) {
    step /= 3;
    for (const x of [iota + step, iota - step]) {
      orderCrossings(pts, n, x, keys, dev, 2 * minSpacing);
      const f = score();
      if (f < best) { best = f; iota = x; }
    }
  }

  orderCrossings(pts, n, iota, keys, dev, 2 * minSpacing);
  // roughness: the 90th percentile of the deviations of the resolved points
  const sorted = Float64Array.from(dev).sort().subarray(n - measure.resolved);
  const roughness = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(0.9 * sorted.length))] : 0;

  // Interpolation nodes: the sorted points, without those that lie too close to the previous
  // node. Two points much closer together than the largest hole in the curve only tell the
  // interpolation a slope, and they tell it badly (their parameter difference is uncertain by
  // the phase error of the trace), which would show up as wiggles across the holes.
  const tOf = a => Math.floor(keys[a] / KEY) / TSCALE;
  let widest = tOf(0) + 1 - tOf(n - 1);
  for (let a = 1; a < n; a++) widest = Math.max(widest, tOf(a) - tOf(a - 1));
  const spacing = Math.max(minSpacing, widest / 6);
  let order = new Int32Array(n), ts = new Float64Array(n);
  let kept = 0;
  for (let a = 0; a < n; a++) {
    const t = tOf(a);
    if (kept > 0 && t - ts[kept - 1] < spacing) continue;
    order[kept] = keys[a] % KEY; ts[kept] = t;
    kept++;
  }
  if (kept > 4 && ts[0] + 1 - ts[kept - 1] < spacing) kept--;         // same across the wrap-around
  order = order.subarray(0, kept); ts = ts.subarray(0, kept);
  let gap = ts[0] + 1 - ts[kept - 1];
  for (let a = 1; a < kept; a++) gap = Math.max(gap, ts[a] - ts[a - 1]);
  gap = Math.min(gap, widest * 1.5);

  // the sorted polygon must go around the magnetic axis exactly once
  let turnsAround = 0;
  let prev = Math.atan2(pts[2 * order[kept - 1] + 1] - axis.Z, pts[2 * order[kept - 1]] - axis.R);
  for (let a = 0; a < kept; a++) {
    const ang = Math.atan2(pts[2 * order[a] + 1] - axis.Z, pts[2 * order[a]] - axis.R);
    let d = ang - prev;
    if (d > Math.PI) d -= TWO_PI; else if (d < -Math.PI) d += TWO_PI;
    turnsAround += d;
    prev = ang;
  }
  const once = Math.abs(Math.abs(turnsAround / TWO_PI) - 1) < 1e-6;

  let kind = 'surface';
  if (roughness > cfg.maxRoughness) kind = 'rough';
  else if (gap > cfg.maxGap) kind = 'unfilled';
  else if (!once) kind = 'rough';
  return { kind, iota, n: kept, order, ts, gap, roughness, drift };
}

const RING = 512;               // points on a cross-section when its flux is computed

/** Does the field line through (R0, Z0) at phi = 0 come back to that point after every turn? Its trace if so. */
function closesOnItself(ctx, R0, Z0, scale) {
  const turns = 3;
  const orbit = traceOrbit(ctx, R0, Z0, turns);
  if (!orbit.ok) return null;
  const tolerance = 1e-5 * scale + 1e-7 * ctx.axis.R;      // well above the error of the integration
  for (let k = 1; k <= turns; k++) {
    if (Math.hypot(orbit.pts[2 * k] - R0, orbit.pts[2 * k + 1] - Z0) > tolerance) return null;
  }
  return orbit;
}

/**
 * The surface through the point a distance s outboard of the axis if the field line from there
 * closes on itself after one turn: such a line does not cover a surface, but in an equilibrium
 * with pressure it lies on a surface of constant pressure (see pressure.js). Null otherwise.
 */
function closedLineSurface(ctx, s) {
  const { axis } = ctx;
  const orbit = closesOnItself(ctx, axis.R + s, axis.Z, s);
  if (!orbit) return null;
  const ring = pressureContour(ctx.field, axis, axis.R + s, axis.Z, RING);
  if (!ring) return null;
  const psi = fluxLabel(ctx.field.B, ring, RING, axis.R, axis.Z);
  // the line winds around the axis a whole number of times per turn
  const iota = Math.round((orbit.wind[orbit.turns] - orbit.wind[0]) / (TWO_PI * orbit.turns));
  return { s, kind: 'surface', iota, psi, turns: 1, orbit: null, cls: null, ring, cross: ring, reason: '' };
}

/**
 * Trace from the point a distance s outboard of the axis and classify, doubling the number of
 * turns while the line has not filled its surface yet.
 * Returns { s, kind: 'surface' | 'cloud' | 'lost', iota, psi, turns, orbit, cls, reason }, and for
 * a surface of closed field lines `ring`, its cross-section at phi = 0, instead of orbit and cls.
 * Every surface also has `cross`, its cross-section at phi = 0 as a closed curve of RING points
 * (R, Z in turn) equally spaced in the curve parameter.
 */
export function probe(ctx, s, turns, turnsMax, cfg, planes = 0) {
  const { axis } = ctx;
  const closed = closedLineSurface(ctx, s);
  if (closed) return closed;
  let orbit, cls;
  for (;;) {
    orbit = traceOrbit(ctx, axis.R + s, axis.Z, turns, { planes });
    if (!orbit.ok) return { s, kind: 'lost', iota: NaN, psi: NaN, turns: orbit.turns, orbit, cls: null, reason: 'lost' };
    cls = classify(orbit, cfg, axis);
    if (cls.kind !== 'unfilled' || turns * 2 > turnsMax) break;
    turns *= 2;
  }
  if (cls.kind !== 'surface') {
    return { s, kind: 'cloud', iota: cls.iota, psi: NaN, turns, orbit, cls, reason: cls.kind };
  }
  // cross-section at phi = 0 as a smooth closed curve, then the flux through it
  const ring = new Float64Array(2 * RING);
  resampleCurve(orbit.pts, 2, 0, cls.order, cls.ts, cls.n, RING, 0, ring);
  const psi = fluxLabel(ctx.field.B, ring, RING, axis.R, axis.Z);
  return { s, kind: 'surface', iota: cls.iota, psi, turns, orbit, cls, cross: ring, reason: '' };
}

/**
 * Scan start points from the axis outwards.
 * Returns the table { s[], psi[], iota[], kind[] } of all samples, the samples that are flux
 * surfaces (monotone in psi), and the last closed surface.
 */
export async function scanField(ctx, limit, cfg, hooks = {}) {
  const pause = hooks.pause || (async () => {});
  const progress = hooks.progress || (() => {});

  // how far out do field lines stay inside the box at all?
  let bound = limit;
  for (let i = 1; i <= 16; i++) {
    const s = limit * i / 16;
    const orbit = traceOrbit(ctx, ctx.axis.R + s, ctx.axis.Z, 12);
    if (!orbit.ok) { bound = s; break; }
  }
  await pause();

  const samples = [];
  const n = cfg.scanPoints;
  for (let i = 1; i <= n; i++) {
    const p = probe(ctx, bound * i / n, cfg.scanTurns, cfg.scanTurnsMax, cfg);
    samples.push(p);
    progress(i / (n + cfg.bisections));
    await pause();
    if (hooks.cancelled && hooks.cancelled()) return null;
    // three lost lines in a row: we are outside for good
    const m = samples.length;
    if (m >= 3 && samples[m - 1].kind === 'lost' && samples[m - 2].kind === 'lost' && samples[m - 3].kind === 'lost') break;
  }

  // last closed surface: outermost sample that is a surface, refined by bisection
  let last = -1;
  for (let i = 0; i < samples.length; i++) if (samples[i].kind === 'surface') last = i;
  if (last >= 0 && last < samples.length - 1) {
    let lo = samples[last], hiS = samples[last + 1].s;
    const extra = [];
    for (let k = 0; k < cfg.bisections; k++) {
      const p = probe(ctx, 0.5 * (lo.s + hiS), cfg.scanTurns, cfg.scanTurnsMax, cfg);
      extra.push(p);
      if (p.kind === 'surface') lo = p; else hiS = p.s;
      progress((n + k + 1) / (n + cfg.bisections));
      await pause();
      if (hooks.cancelled && hooks.cancelled()) return null;
    }
    samples.push(...extra);
    samples.sort((a, b) => a.s - b.s);
  }

  // surfaces in order, keeping psi strictly increasing
  const surfaces = [];
  for (const p of samples) {
    if (p.kind !== 'surface') continue;
    if (surfaces.length && !(p.psi > surfaces[surfaces.length - 1].psi)) continue;
    surfaces.push(p);
  }
  progress(1);
  return { samples, surfaces, bound, lcfs: surfaces.length ? surfaces[surfaces.length - 1] : null };
}

/** Start distance s for a given psi: linear in sqrt(psi) between neighbouring surfaces (psi ~ s^2 near the axis). */
export function startForPsi(surfaces, psi) {
  if (!surfaces.length) return 0;
  const q = Math.sqrt(Math.max(psi, 0));
  let s0 = 0, q0 = 0;
  for (const p of surfaces) {
    const q1 = Math.sqrt(p.psi);
    if (q <= q1) return s0 + (p.s - s0) * (q1 > q0 ? (q - q0) / (q1 - q0) : 1);
    s0 = p.s; q0 = q1;
  }
  return surfaces[surfaces.length - 1].s;
}
