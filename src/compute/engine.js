// The computation behind the page, independent of how it is called (worker.js wraps it for the
// browser; the tests call it directly).
//
//   setField(spec)      compile the field, find the magnetic axis, scan for flux surfaces
//   surfaceAt(psi)      the flux surface with that flux label, or a Poincare cloud if there is none
//   startPoints(n, seed, psiMax)   random field lines for the Poincare section

import * as CFG from '../../config.js';
import { buildField } from '../field/field.js';
import { evaluateConstant } from '../math/expr.js';
import { Tracer } from './trace.js';
import { findAxis, axisCurve } from './axis.js';
import { scanField, probe, startForPsi } from './scan.js';
import { pressureAxis } from './pressure.js';
import { buildSurface } from './surface.js';
import { buildCloud } from './poincare.js';
import { FluxMap, startPoints } from './section.js';

const classifyCfg = {
  maxGap: CFG.MAX_GAP, maxRoughness: CFG.MAX_ROUGHNESS,
  scanPoints: CFG.SCAN_POINTS, scanTurns: CFG.SCAN_TURNS, scanTurnsMax: CFG.SCAN_TURNS_MAX,
  bisections: CFG.LCFS_BISECTIONS,
};

export class Engine {
  constructor() { this.ctx = null; this.scan = null; this.info = null; this.fluxMap = null; }

  /**
   * @param spec  { coords, mode, formulas, params, axisGuess: [exprR, exprZ], limit: expr or '' }
   * @param hooks { progress(fraction, stage), pause(): Promise, cancelled(): boolean }
   * Throws an Error with a readable message if the field cannot be used.
   */
  async setField(spec, hooks = {}) {
    this.ctx = null; this.scan = null; this.info = null; this.fluxMap = null;
    const progress = hooks.progress || (() => {});
    const field = buildField(spec);

    const constant = (src, what) => {
      try { return evaluateConstant(src, spec.params); }
      catch (e) { throw new Error(`${what}: ${e.message}`); }
    };
    const guessR = constant(spec.axisGuess?.[0] || '1', 'Axis guess R');
    const guessZ = constant(spec.axisGuess?.[1] || '0', 'Axis guess Z');
    if (!(guessR > 0)) throw new Error('Axis guess: R must be positive');
    const limitText = (spec.limit || '').trim();
    let limit = limitText ? constant(limitText, 'Scan limit') : CFG.DEFAULT_SCAN_LIMIT * guessR;
    if (!(limit > 0)) throw new Error('Scan limit must be positive');

    // The box a field line must stay in. It is generous outwards, because the axis itself need
    // not be a circle: in the sheared analytic equilibrium it is an ellipse several times as long as wide.
    const makeTracer = (R, Z) => {
      const reach = Math.max(4 * limit, 4 * R);
      return new Tracer(field.B, {
        rtol: CFG.TRACE_RTOL, atol: 1e-3 * CFG.TRACE_RTOL * R, hmax: CFG.TRACE_HMAX,
        Rmin: Math.max(1e-3 * R, R - 3 * limit), Rmax: R + reach, Zmin: Z - reach, Zmax: Z + reach,
      });
    };

    progress(0, 'Finding the magnetic axis');
    let tracer = makeTracer(guessR, guessZ);
    let axis = null;
    {
      // Where every field line closes on itself after one turn, every point is a fixed point of
      // the return map and the usual search has nothing to hold on to. In an equilibrium the
      // axis is then the line where the pressure gradient vanishes.
      const d = 0.05 * limit;
      const closed = [[0, 0], [d, 0], [0, d]].every(([dr, dz]) => {
        const out = new Float64Array(2);
        return tracer.map(guessR + dr, guessZ + dz, out)
          && Math.hypot(out[0] - guessR - dr, out[1] - guessZ - dz) < 1e-7 * guessR;
      });
      if (closed) {
        const found = pressureAxis(field, guessR, guessZ, guessR);
        if (found) axis = { ...found, residual: 0, trace: 2 };
      }
    }
    axis ||= findAxis(tracer, guessR, guessZ);
    if (!axis) {
      throw new Error(`No magnetic axis found near R = ${fmt(guessR)}, Z = ${fmt(guessZ)}. ` +
        'Check the field (B_φ must not vanish) or change the axis guess under Advanced.');
    }
    limit = Math.min(limit, 0.95 * axis.R);
    tracer = makeTracer(axis.R, axis.Z);
    const axisTab = axisCurve(tracer, axis);
    if (!axisTab) throw new Error('The magnetic axis could not be followed once around.');
    const ctx = { field, tracer, axis, axisTab };

    const warnings = [];
    if (Math.abs(axis.trace) > 2 + 1e-6) {
      warnings.push('The closed field line that was found is an X-point, not a magnetic axis.');
    }

    const scan = await scanField(ctx, limit, classifyCfg, {
      pause: hooks.pause, cancelled: hooks.cancelled,
      progress: f => progress(f, 'Scanning for flux surfaces'),
    });
    if (!scan) return null;                       // cancelled
    if (!scan.lcfs) {
      throw new Error('No closed flux surfaces found around the magnetic axis ' +
        `(R = ${fmt(axis.R)}, Z = ${fmt(axis.Z)}).`);
    }
    this.ctx = ctx; this.scan = scan;

    // The outermost surface fixes the colour range, the size of the scene and the divergence check.
    // It has to hold up at full resolution as well; if it does not, fall back to the next one in.
    let edge = null;
    while (scan.surfaces.length) {
      const last = scan.surfaces[scan.surfaces.length - 1];
      const found = this._surface(last.s);
      const before = scan.surfaces.length > 1 ? scan.surfaces[scan.surfaces.length - 2].psi : 0;
      if (found.kind === 'surface' && found.p.psi > before) {
        last.psi = found.p.psi; last.iota = found.p.iota; last.cross = found.p.cross;
        scan.lcfs = last;
        edge = found;
        break;
      }
      scan.surfaces.pop();
    }
    if (!edge) {
      this.ctx = null; this.scan = null;
      throw new Error('No closed flux surfaces found around the magnetic axis ' +
        `(R = ${fmt(axis.R)}, Z = ${fmt(axis.Z)}).`);
    }
    let { bMin, bMax } = edge.mesh;
    const rMax = edge.mesh.rMax, zMax = edge.mesh.zMax;

    // For the Poincare section: psi everywhere in the plane phi = 0 (see FluxMap), and the box in
    // the (R, Z) plane that holds the last closed surface at every phi.
    this.fluxMap = new FluxMap(axis, scan.surfaces, field.B, {
      limit: CFG.SECTION_PSI_LIMIT,
      // the start points stay where field lines can be followed, and well away from R = 0
      box: { Rmin: Math.max(tracer.Rmin, 0.05 * axis.R), Rmax: tracer.Rmax, Zmin: tracer.Zmin, Zmax: tracer.Zmax },
    });
    const frame = { rMin: Infinity, rMax: -Infinity, zMin: Infinity, zMax: -Infinity };
    {
      const pos = edge.mesh.positions;
      for (let v = 0; v < pos.length; v += 3) {
        const R = Math.hypot(pos[v], pos[v + 1]), Z = pos[v + 2];
        if (R < frame.rMin) frame.rMin = R;
        if (R > frame.rMax) frame.rMax = R;
        if (Z < frame.zMin) frame.zMin = Z;
        if (Z > frame.zMax) frame.zMax = Z;
      }
    }
    let divergence = 0;
    const b = new Float64Array(3);
    {
      const a = scan.lcfs.s, pos = edge.mesh.positions, nv = pos.length / 3;
      for (let i = 0; i < 400; i++) {
        const v = Math.floor((i + 0.5) / 400 * nv);
        const x = pos[3 * v], y = pos[3 * v + 1], z = pos[3 * v + 2];
        const R = Math.hypot(x, y), phi = Math.atan2(y, x);
        field.B(R, phi, z, b);
        divergence = Math.max(divergence, Math.abs(field.divB(R, phi, z)) * a / Math.hypot(b[0], b[1], b[2]));
      }
    }
    // include the field strength along the axis in the colour range
    for (let j = 0; j < axisTab.M; j += 8) {
      field.B(axisTab.R[j], j * axisTab.h, axisTab.Z[j], b);
      const mag = Math.hypot(b[0], b[1], b[2]);
      if (mag < bMin) bMin = mag;
      if (mag > bMax) bMax = mag;
    }
    if (divergence > 1e-6) {
      warnings.push(`The field is not divergence-free (∇·B · a/|B| ≈ ${divergence.toExponential(1)}), ` +
        'so its field lines need not stay on surfaces.');
    }

    // axis as a closed 3D curve
    const step = 3, n = Math.floor(axisTab.M / step);
    const curve = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const j = i * step, phi = j * axisTab.h;
      curve[3 * i] = axisTab.R[j] * Math.cos(phi);
      curve[3 * i + 1] = axisTab.R[j] * Math.sin(phi);
      curve[3 * i + 2] = axisTab.Z[j];
    }

    const surfaces = scan.surfaces;
    this.info = {
      axis: { R: axis.R, Z: axis.Z },
      axisCurve: curve,
      psiMax: scan.lcfs.psi,
      psiMin: surfaces[0].psi,
      table: { psi: surfaces.map(p => p.psi), iota: surfaces.map(p => p.iota) },
      bRange: [bMin, bMax],
      sceneRadius: Math.hypot(rMax, zMax),
      majorRadius: axis.R,
      minorRadius: scan.lcfs.s,
      direction: tracer.sign || 1,
      warnings,
      // what the Poincare section needs besides the field itself
      section: {
        frame,
        psiLimit: this.fluxMap.limit,     // largest psi of the start points, as a multiple of psiMax
        box: { Rmin: tracer.Rmin, Rmax: tracer.Rmax, Zmin: tracer.Zmin, Zmax: tracer.Zmax },
        axis: axisTab,                 // the axis at every phi, for axisAt()
      },
    };
    return this.info;
  }

  /**
   * Field lines for the Poincare section: `count` random points in the plane phi = 0, uniform in
   * toroidal flux where psi is at most `fraction` times the psi of the last closed surface (up to
   * info.section.psiLimit). Float64Array of R, Z and psi as a multiple of the last closed surface's,
   * per point.
   */
  startPoints(count, seed, fraction = 1) {
    if (!this.ctx) throw new Error('No field has been set');
    const map = this.fluxMap;
    return startPoints(map, this.ctx.field.B, count, seed, fraction * map.psiEdge, CFG.SECTION_PSI_MIN);
  }

  /**
   * How many times the size of the cross-section of the last closed surface the region of the start
   * points is, for psi up to `fraction` times that of the last closed surface (1 if fraction <= 1).
   */
  regionScale(fraction) {
    if (!this.ctx) throw new Error('No field has been set');
    return this.fluxMap.scaleFor(Math.min(fraction, this.fluxMap.limit) * this.fluxMap.psiEdge);
  }

  /** Trace from a distance s outboard of the axis and build what is found there. */
  _surface(s) {
    const { ctx } = this;
    const p = probe(ctx, s, CFG.SURFACE_TURNS, CFG.SURFACE_TURNS_MAX, classifyCfg, CFG.MESH_PHI);
    if (p.kind !== 'surface') return { kind: p.kind, p };
    const mesh = buildSurface(ctx, p, {
      nTheta: CFG.MESH_THETA, nFine: CFG.MESH_THETA_FINE, nLines: CFG.N_FIELD_LINES, lineTurns: CFG.FIELD_LINE_TURNS,
      planes: CFG.MESH_PHI,
    });
    if (!mesh) return { kind: 'lost', p: { ...p, kind: 'lost', reason: 'lost' } };
    return { kind: 'surface', p, mesh };
  }

  /**
   * What to show for the flux label psi (Wb): { kind: 'surface', psi, iota, turns, closedLines, mesh }
   * or { kind: 'cloud', psi, iota, reason, cloud }.
   */
  surfaceAt(psi) {
    if (!this.ctx) throw new Error('No field has been set');
    const { ctx, scan, info } = this;
    const surfaces = scan.surfaces;
    const sMin = 0.25 * surfaces[0].s, sMax = scan.lcfs.s;
    psi = Math.min(Math.max(psi, 0), info.psiMax);
    let s = Math.min(Math.max(startForPsi(surfaces, psi), sMin), sMax);

    let found = this._surface(s);
    // One correction step if the surface found is not the one that was asked for
    if (found.kind === 'surface' && Math.abs(found.p.psi - psi) > 2e-3 * info.psiMax && psi > surfaces[0].psi * 0.1) {
      const slope = 2 * found.p.psi / s;            // psi ~ s^2
      const s2 = Math.min(Math.max(s + (psi - found.p.psi) / slope, sMin), sMax);
      const again = this._surface(s2);
      if (again.kind === 'surface' && Math.abs(again.p.psi - psi) < Math.abs(found.p.psi - psi)) { found = again; s = s2; }
    }

    if (found.kind === 'surface') {
      return {
        kind: 'surface', psi: found.p.psi, iota: found.p.iota, turns: found.p.turns, mesh: found.mesh,
        closedLines: !!found.p.ring,          // a surface of constant pressure, made of closed field lines
      };
    }
    const cloud = buildCloud(ctx, ctx.axis.R + s, ctx.axis.Z, CFG.CLOUD_TURNS, CFG.CLOUD_POINTS, CFG.CLOUD_SEED);
    return {
      kind: 'cloud', psi, iota: found.p.iota, cloud,
      reason: found.kind === 'lost' ? 'lost' : found.p.reason,
    };
  }
}

function fmt(v) { return Number(v.toPrecision(4)).toString(); }

