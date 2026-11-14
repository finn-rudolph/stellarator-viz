// The magnetic axis as a thin opaque tube. It is not affected by the cut-away.

import { createProgram, SCENE_UNIFORMS, FRAGMENT_COMMON } from './gl.js';

const VS = `#version 300 es
${SCENE_UNIFORMS}
in vec3 aPosition;
in vec3 aNormal;
out vec3 vPosition;
out vec3 vNormal;
void main() {
  vPosition = aPosition;
  vNormal = aNormal;
  gl_Position = uViewProj * vec4(aPosition, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
${SCENE_UNIFORMS}
${FRAGMENT_COMMON}
uniform vec3 uColor;
in vec3 vPosition;
in vec3 vNormal;
out vec4 color;
void main() {
  peel();
  float facing = abs(dot(normalize(vNormal), normalize(uEye - vPosition)));
  color = vec4(uColor * (0.75 + 0.6 * facing), 1.0);
}`;

const SIDES = 10;

export class AxisLayer {
  constructor(gl, color) {
    this.gl = gl;
    this.color = color;
    this.prog = createProgram(gl, VS, FS, { aPosition: 0, aNormal: 1 });
    this.vao = gl.createVertexArray();
    this.vertexBuffer = gl.createBuffer();
    this.indexBuffer = gl.createBuffer();
    this.indexCount = 0;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bindVertexArray(null);
  }

  /** curve: closed polyline (x, y, z per point); radius of the tube in scene units. */
  setCurve(curve, radius) {
    const gl = this.gl;
    const n = curve.length / 3;
    const vertices = new Float32Array(n * SIDES * 6);
    const indices = new Uint32Array(n * SIDES * 6);
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n, b = (i + 1) % n;
      const px = curve[3 * i], py = curve[3 * i + 1], pz = curve[3 * i + 2];
      let tx = curve[3 * b] - curve[3 * a], ty = curve[3 * b + 1] - curve[3 * a + 1], tz = curve[3 * b + 2] - curve[3 * a + 2];
      let len = Math.hypot(tx, ty, tz) || 1;
      tx /= len; ty /= len; tz /= len;
      // frame across the tube: the vertical direction made perpendicular to the tangent, and their cross product
      const d = tz;
      let ux = -d * tx, uy = -d * ty, uz = 1 - d * tz;
      len = Math.hypot(ux, uy, uz) || 1;
      ux /= len; uy /= len; uz /= len;
      const wx = ty * uz - tz * uy, wy = tz * ux - tx * uz, wz = tx * uy - ty * ux;
      for (let k = 0; k < SIDES; k++) {
        const ang = 2 * Math.PI * k / SIDES, c = Math.cos(ang), s = Math.sin(ang);
        const nx = c * ux + s * wx, ny = c * uy + s * wy, nz = c * uz + s * wz;
        const o = 6 * (i * SIDES + k);
        vertices[o] = px + radius * nx; vertices[o + 1] = py + radius * ny; vertices[o + 2] = pz + radius * nz;
        vertices[o + 3] = nx; vertices[o + 4] = ny; vertices[o + 5] = nz;
        const k1 = (k + 1) % SIDES;
        const q = 6 * (i * SIDES + k);
        const v00 = i * SIDES + k, v01 = i * SIDES + k1, v10 = b * SIDES + k, v11 = b * SIDES + k1;
        indices[q] = v00; indices[q + 1] = v01; indices[q + 2] = v10;
        indices[q + 3] = v01; indices[q + 4] = v11; indices[q + 5] = v10;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.indexCount = indices.length;
  }

  clear() { this.indexCount = 0; }

  draw(frame) {
    if (!this.indexCount) return;
    const gl = this.gl, { program, u } = this.prog;
    gl.useProgram(program);
    frame.apply(u, false);
    gl.uniform3fv(u.uColor, this.color);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_INT, 0);
  }
}
