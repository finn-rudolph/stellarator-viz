// The 3D view: owns the WebGL context, the camera and everything that is drawn.

import * as CFG from '../../config.js';
import { createContext, createTexture } from './gl.js';
import { multiply } from '../math/mat4.js';
import { OrbitCamera } from './camera.js';
import { DepthPeeler } from './peel.js';
import { colormapTexture } from './colormap.js';
import { SurfaceLayer } from './surfaceLayer.js';
import { RibbonLayer } from './dashLayer.js';
import { dashPattern } from './dashPattern.js';
import { AxisLayer } from './axisLayer.js';
import { CloudLayer } from './cloudLayer.js';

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
      widthPx: CFG.DASH_WIDTH_PX, color: CFG.DASH_COLOR, rimColor: [0.08, 0.05, 0.12], rim: CFG.DASH_EDGE,
      pattern: dashPattern({
        rows: CFG.N_FIELD_LINES, dash: CFG.DASH_LENGTH, gap: CFG.DASH_GAP, sigma: CFG.DASH_SPREAD, seed: CFG.DASH_SEED,
      }),
    });

    this.fieldRange = [0, 1];
    this.majorRadius = 1;
    this.sceneRadius = 1;
    this.direction = 1;          // +1 if B points towards increasing phi
    this.cut = 0;                // cut-away angle in radians, 0 = off
    this.showField = true;
    this.kind = 'none';          // 'surface' | 'cloud' | 'none'
    this.active = true;          // false while the view is hidden: nothing is drawn then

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
    this.kind = 'none';
    this.surface.visible = false;
    this.cloud.clear(); this.dashes.clear(); this.axis.clear();
    this.invalidate();
  }

  /** result of Engine.surfaceAt(): a flux surface with its field lines, or a Poincare cloud. */
  setSurface(result) {
    if (result.kind === 'surface') {
      const mesh = result.mesh;
      this.kind = 'surface';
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
      this.surface.visible = false;
      this.dashes.clear();
      this.cloud.setPoints(result.cloud);
    }
    this.invalidate();
  }

  setShowField(on) { this.showField = on; this.invalidate(); }

  /** Hidden views are not drawn; what changes meanwhile is drawn when the view comes back. */
  setActive(on) {
    this.active = on;
    if (on) this.resize();
  }

  /** Cut-away: remove the wedge |phi| < degrees / 2 (0 switches it off). */
  setCutaway(degrees) {
    this.cut = Math.min(Math.max(degrees, 0), 359.5) * Math.PI / 180;
    this.invalidate();
  }

  // ---- drawing -----------------------------------------------------------------------------

  get animating() { return this.showField && this.kind === 'surface'; }

  invalidate() {
    this.dirty = true;
    this._schedule();
  }

  _schedule() {
    if (this.frameRequested || !this.active) return;
    this.frameRequested = true;
    requestAnimationFrame(() => {
      this.frameRequested = false;
      if (this.dirty || this.animating) this.render();
      if (this.animating) this._schedule();
    });
  }

  resize() {
    const { canvas } = this;
    if (!this.active) return;                    // hidden: no size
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
    const { canvas, peeler } = this;
    const { viewProj, eye } = this.camera.matrices(peeler.width / peeler.height);
    this._peel(viewProj, eye, performance.now(), this.pixelScale);
    peeler.composite(CFG.BACKGROUND, canvas.width, canvas.height);
    if (this.onFrame) this.onFrame();
  }

  /**
   * Draw the scene into the depth peeler's accumulation texture.
   * @param time        performance.now() of the moment shown: where the dashes are
   * @param pixelScale  pixels of the render target per CSS pixel: sets the width of the dashes and
   *                    the size of the cloud's dots
   */
  _peel(viewProj, eye, time, pixelScale) {
    const gl = this.gl, peeler = this.peeler;
    const seconds = (time - this.start) / 1000;
    // dashes travel along B: towards increasing phi if B_phi > 0
    const dashTravel = this.direction * seconds * CFG.DASH_SPEED;
    // The field lines begin and end in the plane phi = 0, where the dashes fade in and out. With
    // the cut-away that plane is in the middle of the removed wedge, and no fading is needed.
    const dashFade = this.cut > 0 && Number.isInteger(CFG.FIELD_LINE_TURNS) ? 0 : CFG.DASH_FADE;

    const frame = {
      colormap: this.colormap,
      fieldRange: this.fieldRange,
      opacity: CFG.SURFACE_OPACITY,
      pixelScale,
      majorRadius: this.majorRadius,
      sceneRadius: this.sceneRadius,
      layer: 0,
      previousDepth: null,
      cut: this.cut,
      // uniforms shared by all scene programs
      apply(u) {
        gl.uniformMatrix4fv(u.uViewProj, false, viewProj);
        gl.uniform3fv(u.uEye, eye);
        gl.uniform2f(u.uViewport, peeler.width, peeler.height);
        gl.uniform1i(u.uLayer, this.layer);
        gl.uniform1f(u.uCut, this.cut);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.previousDepth);
        gl.uniform1i(u.uPrevDepth, 1);
      },
    };

    peeler.peel((layer, previousDepth) => {
      frame.layer = layer;
      // in the first pass nothing is peeled; bind any depth texture so the sampler is valid
      frame.previousDepth = previousDepth;
      this.axis.draw(frame);
      this.surface.draw(frame);
      this.cloud.draw(frame);
      if (this.kind === 'surface' && this.showField) this.dashes.draw(frame, dashTravel, dashFade);
    });
  }

  // ---- saving ------------------------------------------------------------------------------

  /** What the view shows besides the surface: for the text entries of a saved image. */
  describe() {
    const { camera } = this;
    return {
      showField: this.showField, cut: this.cut,
      azimuth: camera.azimuth, elevation: camera.elevation, distance: camera.distance,
    };
  }

  /**
   * The view as an image without the background, `scale` image pixels per CSS pixel, with the
   * dashes where they were at `time` (performance.now()). Dash widths and dot sizes grow with the
   * scale, so the image looks like the screen.
   *
   * The image is rendered in square tiles, each at twice its resolution and averaged down, so its
   * size is not limited by the GPU. A tile is rendered with a border that is thrown away: WebGL
   * drops a dot of the cloud whose centre is outside the render target, and the border holds the
   * dots that reach into the tile from its neighbours.
   *
   * @param tilePx  size of the tiles in image pixels (smaller if the GPU needs it)
   * @returns { width, height, data: Uint8Array, RGBA with premultiplied alpha, top row first }
   */
  exportImage(scale, time = performance.now(), tilePx = CFG.EXPORT_TILE_PX) {
    const { gl, peeler } = this;
    const SS = 2;                                    // render pixels per image pixel, each way
    const width = Math.max(1, Math.round(this.canvas.clientWidth * scale));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * scale));
    const border = Math.ceil(CFG.CLOUD_POINT_PX * scale) + 2;
    const maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
    const tile = Math.max(64, Math.min(tilePx, Math.floor(maxSize / SS) - 2 * border));
    const size = tile + 2 * border;                  // image pixels rendered per tile, with the border

    const { viewProj, eye } = this.camera.matrices(width / height);
    const target = createTexture(gl, { width: size, height: size, internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE });
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    const data = new Uint8Array(4 * width * height);
    const pixels = new Uint8Array(4 * tile * tile);
    try {
      peeler.resize(SS * size, SS * size);
      for (let top = 0; top < height; top += tile) {
        for (let left = 0; left < width; left += tile) {
          // the tile with its border, x0..x0+size and y0..y0+size in image pixels (y down), stretched
          // to fill the render target: clip coordinates x -> sx (x - cx w), y -> sy (y - cy w)
          const x0 = left - border, y0 = top - border;
          const sx = width / size, sy = height / size;
          const cx = (2 * x0 + size) / width - 1, cy = 1 - (2 * y0 + size) / height;
          const stretch = new Float32Array([sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, -cx * sx, -cy * sy, 0, 1]);
          this._peel(multiply(stretch, viewProj), eye, time, SS * scale);
          peeler.resolve(framebuffer, size, size);

          // the tile without its border; WebGL counts rows from the bottom
          const w = Math.min(tile, width - left), h = Math.min(tile, height - top);
          gl.readPixels(border, size - border - h, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          for (let r = 0; r < h; r++) {
            data.set(pixels.subarray(4 * w * r, 4 * w * (r + 1)), 4 * ((top + h - 1 - r) * width + left));
          }
        }
      }
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(target);
      this.resize();                                 // the render targets of the screen again
    }
    return { width, height, data };
  }
}
