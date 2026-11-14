// The flux surface: a (theta, phi) grid of triangles, coloured by |B|, semi-transparent.

import { createProgram, SCENE_UNIFORMS, FRAGMENT_COMMON } from './gl.js';

const VS = `#version 300 es
${SCENE_UNIFORMS}
in vec3 aPosition;
in vec3 aNormal;
in float aField;
out vec3 vPosition;
out vec3 vNormal;
out float vField;
void main() {
  vPosition = aPosition;
  vNormal = aNormal;
  vField = aField;
  gl_Position = uViewProj * vec4(aPosition, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
${SCENE_UNIFORMS}
${FRAGMENT_COMMON}
uniform sampler2D uColormap;
uniform vec2 uFieldRange;
uniform float uOpacity;
in vec3 vPosition;
in vec3 vNormal;
in float vField;
out vec4 color;
void main() {
  if (cutAway(vPosition)) discard;
  peel();
  float t = clamp((vField - uFieldRange.x) / max(uFieldRange.y - uFieldRange.x, 1e-12), 0.0, 1.0);
  vec3 base = texture(uColormap, vec2(t, 0.5)).rgb;

  // gentle shading that keeps the colours readable: a light at the camera, a little from above;
  // the inside of the surface (seen through the cut or through the front) is slightly darker
  vec3 n = normalize(vNormal);
  vec3 toEye = normalize(uEye - vPosition);
  float facing = dot(n, toEye);
  bool inside = facing < 0.0;
  if (inside) n = -n;
  float shade = 0.66 + 0.30 * abs(facing) + 0.10 * max(dot(n, normalize(vec3(0.25, 0.15, 0.95))), 0.0);
  if (inside) shade *= 0.86;
  color = vec4(base * shade * uOpacity, uOpacity);
}`;

export class SurfaceLayer {
  constructor(gl) {
    this.gl = gl;
    this.prog = createProgram(gl, VS, FS, { aPosition: 0, aNormal: 1, aField: 2 });
    this.vao = gl.createVertexArray();
    this.buffers = { position: gl.createBuffer(), normal: gl.createBuffer(), field: gl.createBuffer(), index: gl.createBuffer() };
    this.grid = '';
    this.indexCount = 0;
    this.visible = false;

    gl.bindVertexArray(this.vao);
    const attribute = (buffer, index, size) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, size, gl.FLOAT, false, 0, 0);
    };
    attribute(this.buffers.position, 0, 3);
    attribute(this.buffers.normal, 1, 3);
    attribute(this.buffers.field, 2, 1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers.index);
    gl.bindVertexArray(null);
  }

  /** mesh: { nTheta, nPhi, positions, normals, bmag } with vertex (i, j) at index j * nTheta + i. */
  setMesh(mesh) {
    const gl = this.gl;
    const upload = (buffer, data) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    };
    upload(this.buffers.position, mesh.positions);
    upload(this.buffers.normal, mesh.normals);
    upload(this.buffers.field, mesh.bmag);

    const key = mesh.nTheta + 'x' + mesh.nPhi;
    if (key !== this.grid) {
      // the grid is periodic in both directions
      const { nTheta: nt, nPhi: np } = mesh;
      const index = new Uint32Array(6 * nt * np);
      let o = 0;
      for (let j = 0; j < np; j++) {
        const jn = (j + 1) % np;
        for (let i = 0; i < nt; i++) {
          const i1 = (i + 1) % nt;
          const a = j * nt + i, b = j * nt + i1, c = jn * nt + i, d = jn * nt + i1;
          index[o++] = a; index[o++] = b; index[o++] = c;
          index[o++] = b; index[o++] = d; index[o++] = c;
        }
      }
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers.index);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      this.grid = key;
      this.indexCount = index.length;
    }
    this.visible = true;
  }

  draw(frame) {
    if (!this.visible) return;
    const gl = this.gl, { program, u } = this.prog;
    gl.useProgram(program);
    frame.apply(u);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frame.colormap);
    gl.uniform1i(u.uColormap, 0);
    gl.uniform2f(u.uFieldRange, frame.fieldRange[0], frame.fieldRange[1]);
    gl.uniform1f(u.uOpacity, frame.opacity);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_INT, 0);
  }
}
