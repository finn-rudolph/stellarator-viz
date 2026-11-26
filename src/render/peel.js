// Order-independent transparency by depth peeling.
//
// A torus drawn at 80 % opacity overlaps itself up to four times, and ordinary alpha blending
// needs those layers drawn back to front, which a single mesh cannot provide. Depth peeling
// instead renders the scene several times: each pass keeps, per pixel, the nearest fragment
// that lies behind the one kept by the pass before. The layers are blended front to back as
// they arrive, and at the end the result is laid over the background colour.
//
// Everything is rendered at a higher resolution than the canvas and averaged down in the last
// step, which is what smooths the edges. For a saved image the last step leaves out the background
// and writes into a texture instead (resolve()).

import { createProgram, createTexture } from './gl.js';

const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const COPY_FS = `#version 300 es
precision highp float;
uniform sampler2D uLayerColor;
out vec4 color;
void main() { color = texelFetch(uLayerColor, ivec2(gl_FragCoord.xy), 0); }`;

const FINAL_FS = `#version 300 es
precision highp float;
uniform sampler2D uAccum;
uniform vec3 uBackground;
uniform bool uOverBackground;   // false: keep the transparency (premultiplied alpha)
uniform vec2 uCanvas;
out vec4 color;
void main() {
  vec4 a = texture(uAccum, gl_FragCoord.xy / uCanvas);
  color = uOverBackground ? vec4(a.rgb + (1.0 - a.a) * uBackground, 1.0) : a;
}`;

export class DepthPeeler {
  constructor(gl, passes) {
    this.gl = gl;
    this.passes = passes;
    this.width = 0; this.height = 0;
    this.copy = createProgram(gl, FULLSCREEN_VS, COPY_FS);
    this.final = createProgram(gl, FULLSCREEN_VS, FINAL_FS);
    this.vao = gl.createVertexArray();          // no attributes: the vertex shader uses gl_VertexID
    this.layerFbo = gl.createFramebuffer();
    this.accumFbo = gl.createFramebuffer();
    this.textures = [];
  }

  /** (Re)create the render targets for a scene resolution of width x height pixels. */
  resize(width, height) {
    if (width === this.width && height === this.height) return;
    const gl = this.gl;
    this.width = width; this.height = height;
    this.textures.forEach(t => gl.deleteTexture(t));
    const rgba = filter => createTexture(gl, {
      width, height, internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter,
    });
    const depth = () => createTexture(gl, {
      width, height, internalFormat: gl.DEPTH_COMPONENT32F, format: gl.DEPTH_COMPONENT, type: gl.FLOAT,
    });
    this.layerColor = rgba(gl.NEAREST);
    this.accum = rgba(gl.LINEAR);
    this.depth = [depth(), depth()];
    this.textures = [this.layerColor, this.accum, ...this.depth];

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.layerFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.layerColor, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.accumFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.accum, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /**
   * Render the layers of the scene and blend them, front to back, into the accumulation texture.
   * Then composite() or resolve() it.
   * @param drawScene   function (layer, previousDepthTexture) that draws every object;
   *                    fragments must be written with premultiplied alpha
   */
  peel(drawScene) {
    const gl = this.gl;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.accumFbo);
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    for (let layer = 0; layer < this.passes; layer++) {
      // peel one layer
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.layerFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depth[layer % 2], 0);
      gl.viewport(0, 0, this.width, this.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clearDepth(1);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      drawScene(layer, this.depth[(layer + 1) % 2]);

      // put it behind what has been accumulated so far:  C += (1 - A) c,  A += (1 - A) a
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.accumFbo);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE_MINUS_DST_ALPHA, gl.ONE);
      gl.useProgram(this.copy.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.layerColor);
      gl.uniform1i(this.copy.u.uLayerColor, 0);
      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    gl.bindVertexArray(null);
  }

  /**
   * After peel(): onto the canvas, over the background.
   * @param background  [r, g, b]
   * @param canvasWidth, canvasHeight  size of the canvas' drawing buffer
   */
  composite(background, canvasWidth, canvasHeight) {
    this._final(null, canvasWidth, canvasHeight, background);
  }

  /**
   * After peel(): the picture without a background, premultiplied, averaged down into `framebuffer`
   * of width x height pixels. Exact 2 x 2 averages if the scene is rendered at twice that size.
   */
  resolve(framebuffer, width, height) {
    this._final(framebuffer, width, height, null);
  }

  /** Into a framebuffer (null: the canvas), over the background, or without one if background is null. */
  _final(framebuffer, width, height, background) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.final.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.accum);
    gl.uniform1i(this.final.u.uAccum, 0);
    gl.uniform1i(this.final.u.uOverBackground, background ? 1 : 0);
    gl.uniform3fv(this.final.u.uBackground, background || [0, 0, 0]);
    gl.uniform2f(this.final.u.uCanvas, width, height);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }
}
