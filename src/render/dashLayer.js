// Lines drawn as thin ribbons that always face the camera and have a fixed width in pixels
// (WebGL itself only draws lines one pixel wide). Used for
//   - the field lines: short white dashes that travel along the line,
//   - the outlines of the cross-section on the two faces of the cut-away (solid).

import { createProgram, SCENE_UNIFORMS, FRAGMENT_COMMON } from './gl.js';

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
in float aPhase;               // random offset of the dash pattern, per line
out vec3 vPosition;
out float vSide;
out float vTau;
out float vTauEnd;
out float vPhase;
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
  vPhase = aPhase;
}`;

const FS = `#version 300 es
precision highp float;
${SCENE_UNIFORMS}
${FRAGMENT_COMMON}
uniform bool uDashed;
uniform float uShift;          // how far the pattern has travelled, in periods (0..1)
uniform float uPeriod;
uniform float uDuty;
uniform float uFade;
uniform float uRim;            // opacity of the dark rim
uniform vec3 uColor;
uniform vec3 uRimColor;
in vec3 vPosition;
in float vSide;
in float vTau;
in float vTauEnd;
in float vPhase;
out vec4 color;
void main() {
  if (cutAway(vPosition)) discard;
  float along = 1.0;
  if (uDashed) {
    float p = fract(vTau / uPeriod - uShift + vPhase);
    float soft = 0.05;
    along = smoothstep(0.0, soft, p) * (1.0 - smoothstep(uDuty - soft, uDuty, p));
    along *= smoothstep(0.0, uFade, vTau) * smoothstep(0.0, uFade, vTauEnd - vTau);
  }
  // across the ribbon: bright core, thin dark rim, soft outer edge
  float s = abs(vSide);
  float core = 1.0 - smoothstep(0.50, 0.72, s);
  float cover = 1.0 - smoothstep(0.80, 1.0, s);
  float alpha = along * cover * mix(uRim, 1.0, core);
  if (alpha < 0.02) discard;
  peel();
  color = vec4(mix(uRimColor, uColor, core) * alpha, alpha);
}`;

const STRIDE = 10;      // floats per vertex: position 3, tangent 3, side, tau, tauEnd, phase

export class RibbonLayer {
  /**
   * @param style { dashed, color, rimColor, rim, widthPx }; for dashes also period, duty, fade
   *              (lengths in the units of tau)
   */
  constructor(gl, style) {
    this.gl = gl;
    this.style = style;
    this.prog = createProgram(gl, VS, FS, { aPosition: 0, aTangent: 1, aSide: 2, aTau: 3, aTauEnd: 4, aPhase: 5 });
    this.vao = gl.createVertexArray();
    this.vertexBuffer = gl.createBuffer();
    this.indexBuffer = gl.createBuffer();
    this.indexCount = 0;
    this.visible = true;
    this.useCut = true;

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
   * @param lines array of { positions: Float32Array (x, y, z per point), count, tau?: Float32Array, closed? }
   */
  setLines(lines) {
    const gl = this.gl;
    let points = 0, segments = 0;
    for (const l of lines) {
      const n = l.count + (l.closed ? 1 : 0);
      points += n; segments += n - 1;
    }
    const vertices = new Float32Array(2 * points * STRIDE);
    const indices = new Uint32Array(6 * segments);
    let v = 0, o = 0;
    lines.forEach((line, lineIndex) => {
      const { positions: p, count, tau, closed } = line;
      const n = count + (closed ? 1 : 0);
      const tauEnd = tau ? tau[count - 1] : 1;
      // a different pattern offset for every line, so that the dashes do not march in step
      const phase = (Math.sin(12.9898 * (lineIndex + 1)) * 43758.5453) % 1;
      for (let q = 0; q < n; q++) {
        const i = q % count;
        let a = q - 1, b = q + 1;
        if (closed) { a = (a + count) % count; b %= count; } else { a = Math.max(a, 0); b = Math.min(b, count - 1); }
        let tx = p[3 * b] - p[3 * a], ty = p[3 * b + 1] - p[3 * a + 1], tz = p[3 * b + 2] - p[3 * a + 2];
        const len = Math.hypot(tx, ty, tz) || 1;
        tx /= len; ty /= len; tz /= len;
        for (const side of [-1, 1]) {
          const k = v * STRIDE;
          vertices[k] = p[3 * i]; vertices[k + 1] = p[3 * i + 1]; vertices[k + 2] = p[3 * i + 2];
          vertices[k + 3] = tx; vertices[k + 4] = ty; vertices[k + 5] = tz;
          vertices[k + 6] = side;
          vertices[k + 7] = tau ? tau[i] : 0;
          vertices[k + 8] = tauEnd;
          vertices[k + 9] = phase;
          v++;
        }
        if (q > 0) {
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

  /** @param shift  position of the dash pattern in periods (ignored for solid lines) */
  draw(frame, shift = 0) {
    if (!this.visible || !this.indexCount) return;
    const gl = this.gl, { program, u } = this.prog, s = this.style;
    gl.useProgram(program);
    frame.apply(u, this.useCut);
    gl.uniform1f(u.uHalfWidth, 0.5 * s.widthPx * frame.pixelScale / 0.62);
    gl.uniform1f(u.uTangentStep, 1e-3 * frame.sceneRadius);
    gl.uniform1f(u.uDepthBias, 5e-4);
    gl.uniform1i(u.uDashed, s.dashed ? 1 : 0);
    gl.uniform1f(u.uShift, shift);
    gl.uniform1f(u.uPeriod, (s.period || 1) * frame.majorRadius);
    gl.uniform1f(u.uDuty, s.duty || 1);
    gl.uniform1f(u.uFade, (s.fade || 1) * frame.majorRadius);
    gl.uniform1f(u.uRim, s.rim);
    gl.uniform3fv(u.uColor, s.color);
    gl.uniform3fv(u.uRimColor, s.rimColor);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_INT, 0);
  }
}
