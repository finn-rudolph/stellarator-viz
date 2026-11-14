// Poincare cloud: points on one field line, drawn as round dots coloured by |B|.

import { createProgram, SCENE_UNIFORMS, FRAGMENT_COMMON } from './gl.js';

const VS = `#version 300 es
${SCENE_UNIFORMS}
uniform float uSize;
in vec3 aPosition;
in float aField;
out vec3 vPosition;
out float vField;
void main() {
  vPosition = aPosition;
  vField = aField;
  gl_Position = uViewProj * vec4(aPosition, 1.0);
  gl_PointSize = uSize;
}`;

const FS = `#version 300 es
precision highp float;
${SCENE_UNIFORMS}
${FRAGMENT_COMMON}
uniform sampler2D uColormap;
uniform vec2 uFieldRange;
in vec3 vPosition;
in float vField;
out vec4 color;
void main() {
  if (cutAway(vPosition)) discard;
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  peel();
  float t = clamp((vField - uFieldRange.x) / max(uFieldRange.y - uFieldRange.x, 1e-12), 0.0, 1.0);
  vec3 base = texture(uColormap, vec2(t, 0.5)).rgb;
  color = vec4(base * (1.0 - 0.25 * r2), 1.0);      // slightly darker towards the rim: reads as a dot
}`;

export class CloudLayer {
  constructor(gl, sizePx) {
    this.gl = gl;
    this.sizePx = sizePx;
    this.prog = createProgram(gl, VS, FS, { aPosition: 0, aField: 1 });
    this.vao = gl.createVertexArray();
    this.positionBuffer = gl.createBuffer();
    this.fieldBuffer = gl.createBuffer();
    this.count = 0;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fieldBuffer);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  setPoints(cloud) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, cloud.positions, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fieldBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, cloud.bmag, gl.DYNAMIC_DRAW);
    this.count = cloud.count;
  }

  clear() { this.count = 0; }

  draw(frame) {
    if (!this.count) return;
    const gl = this.gl, { program, u } = this.prog;
    gl.useProgram(program);
    frame.apply(u, true);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, frame.colormap);
    gl.uniform1i(u.uColormap, 0);
    gl.uniform2f(u.uFieldRange, frame.fieldRange[0], frame.fieldRange[1]);
    gl.uniform1f(u.uSize, this.sizePx * frame.pixelScale);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.POINTS, 0, this.count);
  }
}
