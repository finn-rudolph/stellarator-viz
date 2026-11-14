// The 3D view: owns the WebGL context, the camera and everything that is drawn.

import * as CFG from '../../config.js';
import { createContext } from './gl.js';
import { OrbitCamera } from './camera.js';
import { DepthPeeler } from './peel.js';
import { colormapTexture } from './colormap.js';
import { SurfaceLayer } from './surfaceLayer.js';
import { RibbonLayer } from './dashLayer.js';
import { AxisLayer } from './axisLayer.js';
import { CloudLayer } from './cloudLayer.js';

const TWO_PI = 2 * Math.PI;

export class Scene {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = createContext(canvas);
    this.camera = new OrbitCamera(canvas, () => this.invalidate());
    this.peeler = new DepthPeeler(gl, CFG.PEEL_PASSES);
    this.colormap = colormapTexture(gl);

    this.surface = new SurfaceLayer(gl);
    this.cloud = new CloudLayer(gl, CFG.CLOUD_POINT_PX);
    this.axis = new AxisLayer(gl, CFG.AXIS_COLOR);
    this.dashes = new RibbonLayer(gl, {
      dashed: true, widthPx: CFG.DASH_WIDTH_PX, color: CFG.DASH_COLOR, rimColor: [0.08, 0.05, 0.12],
      rim: CFG.DASH_EDGE, period: CFG.DASH_PERIOD, duty: CFG.DASH_DUTY, fade: CFG.DASH_FADE,
    });
    this.outlines = new RibbonLayer(gl, {
      dashed: false, widthPx: CFG.OUTLINE_WIDTH_PX, color: CFG.OUTLINE_COLOR, rimColor: CFG.OUTLINE_COLOR, rim: 1,
    });
    this.outlines.useCut = false;

    this.fieldRange = [0, 1];
    this.majorRadius = 1;
    this.sceneRadius = 1;
    this.direction = 1;          // +1 if B points towards increasing phi
    this.cut = 0;                // cut-away angle in radians, 0 = off
    this.showField = true;
    this.mesh = null;            // the surface currently shown (kept for the cut outlines)
    this.kind = 'none';          // 'surface' | 'cloud' | 'none'

    this.pixelScale = 1;
    this.dirty = true;
    this.frameRequested = false;
    this.start = performance.now();
    this.onFrame = null;         // optional hook, called after every rendered frame

    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  // ---- what to show ------------------------------------------------------------------------

  /** A new field: axis, colour range and scale of the scene. */
  setField(info) {
    this.fieldRange = info.bRange;
    this.majorRadius = info.majorRadius;
    this.sceneRadius = info.sceneRadius;
    this.direction = info.direction;
    this.camera.setSceneRadius(info.sceneRadius);
    this.axis.setCurve(info.axisCurve, CFG.AXIS_RADIUS * info.majorRadius);
    this.invalidate();
  }

  /** Nothing to show (e.g. while a broken field is being edited). */
  clear() {
    this.kind = 'none'; this.mesh = null;
    this.surface.visible = false;
    this.cloud.clear(); this.dashes.clear(); this.outlines.clear(); this.axis.clear();
    this.invalidate();
  }

  /** result of Engine.surfaceAt(): a flux surface with its field lines, or a Poincare cloud. */
  setSurface(result) {
    if (result.kind === 'surface') {
      const mesh = result.mesh;
      this.kind = 'surface';
      this.mesh = mesh;
      this.surface.setMesh(mesh);
      this.cloud.clear();
      const { count, points, positions, tau } = mesh.lines;
      const lines = [];
      for (let l = 0; l < count; l++) {
        lines.push({
          positions: positions.subarray(3 * l * points, 3 * (l + 1) * points),
          tau: tau.subarray(l * points, (l + 1) * points),
          count: points,
        });
      }
      this.dashes.setLines(lines);
    } else {
      this.kind = 'cloud';
      this.mesh = null;
      this.surface.visible = false;
      this.dashes.clear();
      this.cloud.setPoints(result.cloud);
    }
    this._updateOutlines();
    this.invalidate();
  }

  setShowField(on) { this.showField = on; this.invalidate(); }

  /** Cut-away: remove the wedge 0 < phi < degrees (0 switches it off). */
  setCutaway(degrees) {
    this.cut = Math.min(Math.max(degrees, 0), 359.5) * Math.PI / 180;
    this._updateOutlines();
    this.invalidate();
  }

  /** Outline of the surface's cross-section on the two faces of the cut. */
  _updateOutlines() {
    if (!this.mesh || this.cut <= 0) { this.outlines.clear(); return; }
    const { nTheta: nt, nPhi: np, positions } = this.mesh;
    const ringAt = angle => {
      const f = (angle / TWO_PI) * np;
      const j0 = Math.floor(f) % np, j1 = (j0 + 1) % np, t = f - Math.floor(f);
      const ring = new Float32Array(3 * nt);
      for (let i = 0; i < 3 * nt; i++) {
        ring[i] = (1 - t) * positions[3 * nt * j0 + i] + t * positions[3 * nt * j1 + i];
      }
      return { positions: ring, count: nt, closed: true };
    };
    this.outlines.setLines([ringAt(0), ringAt(this.cut)]);
  }

  // ---- drawing -----------------------------------------------------------------------------

  get animating() { return this.showField && this.kind === 'surface'; }

  invalidate() {
    this.dirty = true;
    this._schedule();
  }

  _schedule() {
    if (this.frameRequested) return;
    this.frameRequested = true;
    requestAnimationFrame(() => {
      this.frameRequested = false;
      if (this.dirty || this.animating) this.render();
      if (this.animating) this._schedule();
    });
  }

  resize() {
    const { canvas } = this;
    const cssWidth = Math.max(1, canvas.clientWidth), cssHeight = Math.max(1, canvas.clientHeight);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
    // supersampling factor, limited so that the render targets stay a reasonable size
    let scale = Math.max(CFG.MIN_RENDER_SCALE, dpr);
    scale = Math.min(scale, Math.sqrt(9e6 / (cssWidth * cssHeight)));
    const limit = this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE);
    scale = Math.min(scale, limit / cssWidth, limit / cssHeight);
    this.pixelScale = scale;
    this.peeler.resize(Math.round(cssWidth * scale), Math.round(cssHeight * scale));
    this.invalidate();
  }

  render() {
    this.dirty = false;
    const gl = this.gl, peeler = this.peeler;
    const { viewProj, eye } = this.camera.matrices(peeler.width / peeler.height);
    const time = (performance.now() - this.start) / 1000;
    // dashes travel along B: towards increasing phi if B_phi > 0
    const shift = this.direction * time * CFG.DASH_SPEED / CFG.DASH_PERIOD;
    const dashShift = shift - Math.floor(shift);

    const frame = {
      colormap: this.colormap,
      fieldRange: this.fieldRange,
      opacity: CFG.SURFACE_OPACITY,
      pixelScale: this.pixelScale,
      majorRadius: this.majorRadius,
      sceneRadius: this.sceneRadius,
      layer: 0,
      previousDepth: null,
      cut: this.cut,
      // uniforms shared by all scene programs
      apply(u, useCut = true) {
        gl.uniformMatrix4fv(u.uViewProj, false, viewProj);
        gl.uniform3fv(u.uEye, eye);
        gl.uniform2f(u.uViewport, peeler.width, peeler.height);
        gl.uniform1i(u.uLayer, this.layer);
        gl.uniform1f(u.uCut, useCut ? this.cut : 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.previousDepth);
        gl.uniform1i(u.uPrevDepth, 1);
      },
    };

    peeler.render((layer, previousDepth) => {
      frame.layer = layer;
      // in the first pass nothing is peeled; bind any depth texture so the sampler is valid
      frame.previousDepth = previousDepth;
      this.axis.draw(frame);
      this.surface.draw(frame);
      this.cloud.draw(frame);
      if (this.kind === 'surface') {
        this.outlines.draw(frame);
        if (this.showField) this.dashes.draw(frame, dashShift);
      }
    }, CFG.BACKGROUND, this.canvas.width, this.canvas.height);

    if (this.onFrame) this.onFrame();
  }
}
