// The field lines: thin white dashes of random length that travel along the line. Each line is
// drawn as a thin ribbon that always faces the camera and has a fixed width in pixels (WebGL itself
// only draws lines one pixel wide).
//
// Where a line is drawn is looked up in a pattern (see dashPattern.js) that has one row per line and
// moves along the lines.

import { createProgram, createTexture, SCENE_UNIFORMS, FRAGMENT_COMMON } from './gl.js';

const VS = `#version 300 es
${SCENE_UNIFORMS}
uniform float uHalfWidth;      // pixels
uniform float uTangentStep;    // a short length in scene units
uniform float uDepthBias;
in vec3 aPosition;
in vec3 aTangent;
in float aSide;                // -1 or +1: which edge of the ribbon
in float aTau;                 // travel-time coordinate along the line
in float aTauEnd;              // its value at the end of the line
in float aLine;                // number of the line: its row in the pattern
out vec3 vPosition;
out float vSide;
out float vTau;
out float vTauEnd;
flat out float vLine;
void main() {
  vec4 here = uViewProj * vec4(aPosition, 1.0);
  vec4 ahead = uViewProj * vec4(aPosition + aTangent * uTangentStep, 1.0);
  vec2 dir = (ahead.xy / ahead.w - here.xy / here.w) * uViewport;
  float len = length(dir);
  dir = len > 1e-6 ? dir / len : vec2(1.0, 0.0);
  vec2 offset = vec2(-dir.y, dir.x) * aSide * uHalfWidth;
  gl_Position = here;
  gl_Position.xy += offset * 2.0 / uViewport * here.w;
  gl_Position.z -= uDepthBias * here.w;      // just in front of the surface the line lies on
  vPosition = aPosition;
  vSide = aSide;
  vTau = aTau;
  vTauEnd = aTauEnd;
  vLine = aLine;
}`;

const FS = `#version 300 es
precision highp float;
${SCENE_UNIFORMS}
${FRAGMENT_COMMON}
uniform highp sampler2D uPattern;   // row = line; texel = start and end of the dash nearest to it, where
                                   // 0..1 is one pattern length
uniform float uPatternLength;  // in the units of tau
uniform float uTravel;         // how far the pattern has moved along the lines, in the units of tau
uniform float uFade;           // length over which a line fades in and out at its ends; 0 = no fading
uniform float uRim;            // opacity of the dark rim
uniform vec3 uColor;
uniform vec3 uRimColor;
in vec3 vPosition;
in float vSide;
in float vTau;
in float vTauEnd;
flat in float vLine;
out vec4 color;
void main() {
  if (cutAway(vPosition)) discard;
  // along the ribbon: the dash at this place of the moving pattern, its two ends one pixel soft
  float x = fract((vTau - uTravel) / uPatternLength);
  ivec2 size = textureSize(uPattern, 0);
  ivec2 texel = ivec2(min(int(x * float(size.x)), size.x - 1), int(vLine + 0.5) % size.y);
  vec2 dash = texelFetch(uPattern, texel, 0).rg;
  float pixel = max(fwidth(vTau) / uPatternLength, 1e-7);
  float along = clamp((x - dash.x) / pixel + 0.5, 0.0, 1.0) * clamp((dash.y - x) / pixel + 0.5, 0.0, 1.0);
  if (uFade > 0.0) along *= smoothstep(0.0, uFade, vTau) * smoothstep(0.0, uFade, vTauEnd - vTau);
  // across the ribbon: bright core, thin dark rim, soft outer edge
  float s = abs(vSide);
  float core = 1.0 - smoothstep(0.50, 0.72, s);
  float cover = 1.0 - smoothstep(0.80, 1.0, s);
  float alpha = along * cover * mix(uRim, 1.0, core);
  if (alpha < 0.02) discard;
  peel();
  color = vec4(mix(uRimColor, uColor, core) * alpha, alpha);
}`;

const STRIDE = 10;      // floats per vertex: position 3, tangent 3, side, tau, tauEnd, line

export class RibbonLayer {
  /**
   * @param style { color, rimColor, rim, widthPx, pattern: result of dashPattern() }
   */
  constructor(gl, style) {
    this.gl = gl;
    this.style = style;
    this.prog = createProgram(gl, VS, FS, { aPosition: 0, aTangent: 1, aSide: 2, aTau: 3, aTauEnd: 4, aLine: 5 });
    const pattern = this.pattern = style.pattern;
    this.patternTexture = createTexture(gl, {
      width: pattern.width, height: pattern.rows, internalFormat: gl.RG32F, format: gl.RG, type: gl.FLOAT,
      data: pattern.data,
    });
    this.vao = gl.createVertexArray();
    this.vertexBuffer = gl.createBuffer();
    this.indexBuffer = gl.createBuffer();
    this.indexCount = 0;
    this.visible = true;

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    const bytes = 4 * STRIDE;
    [[0, 3, 0], [1, 3, 3], [2, 1, 6], [3, 1, 7], [4, 1, 8], [5, 1, 9]].forEach(([index, size, offset]) => {
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, size, gl.FLOAT, false, bytes, 4 * offset);
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bindVertexArray(null);
  }

  /**
   * @param lines array of { positions: Float32Array (x, y, z per point), count, tau: Float32Array }
   */
  setLines(lines) {
    const gl = this.gl;
    let points = 0, segments = 0;
    for (const l of lines) { points += l.count; segments += l.count - 1; }
    const vertices = new Float32Array(2 * points * STRIDE);
    const indices = new Uint32Array(6 * segments);
    let v = 0, o = 0;
    lines.forEach((line, lineIndex) => {
      const { positions: p, count, tau } = line;
      const tauEnd = tau[count - 1];
      for (let i = 0; i < count; i++) {
        const a = Math.max(i - 1, 0), b = Math.min(i + 1, count - 1);
        let tx = p[3 * b] - p[3 * a], ty = p[3 * b + 1] - p[3 * a + 1], tz = p[3 * b + 2] - p[3 * a + 2];
        const len = Math.hypot(tx, ty, tz) || 1;
        tx /= len; ty /= len; tz /= len;
        for (const side of [-1, 1]) {
          const k = v * STRIDE;
          vertices[k] = p[3 * i]; vertices[k + 1] = p[3 * i + 1]; vertices[k + 2] = p[3 * i + 2];
          vertices[k + 3] = tx; vertices[k + 4] = ty; vertices[k + 5] = tz;
          vertices[k + 6] = side;
          vertices[k + 7] = tau[i];
          vertices[k + 8] = tauEnd;
          vertices[k + 9] = lineIndex;
          v++;
        }
        if (i > 0) {
          const base = v - 4;                   // the four vertices of this segment
          indices[o++] = base; indices[o++] = base + 1; indices[o++] = base + 2;
          indices[o++] = base + 1; indices[o++] = base + 3; indices[o++] = base + 2;
        }
      }
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);
    this.indexCount = o;
  }

  clear() { this.indexCount = 0; }

  /**
   * @param travel  how far the pattern has moved along the lines, in major radii
   * @param fade    length over which the lines fade in and out at their ends, in major radii (0: no fading)
   */
  draw(frame, travel = 0, fade = 0) {
    if (!this.visible || !this.indexCount) return;
    const gl = this.gl, { program, u } = this.prog, s = this.style;
    const length = this.pattern.length;
    gl.useProgram(program);
    frame.apply(u);
    gl.uniform1f(u.uHalfWidth, 0.5 * s.widthPx * frame.pixelScale / 0.62);
    gl.uniform1f(u.uTangentStep, 1e-3 * frame.sceneRadius);
    gl.uniform1f(u.uDepthBias, 5e-4);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.patternTexture);
    gl.uniform1i(u.uPattern, 2);
    gl.uniform1f(u.uPatternLength, length * frame.majorRadius);
    gl.uniform1f(u.uTravel, (travel - length * Math.floor(travel / length)) * frame.majorRadius);
    gl.uniform1f(u.uFade, fade * frame.majorRadius);
    gl.uniform1f(u.uRim, s.rim);
    gl.uniform3fv(u.uColor, s.color);
    gl.uniform3fv(u.uRimColor, s.rimColor);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_INT, 0);
  }
}
