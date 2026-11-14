// Small WebGL2 helpers.

export function createContext(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false });
  if (!gl) throw new Error('WebGL2 is not available in this browser.');
  return gl;
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error('Shader compile error: ' + log + '\n' + source);
  }
  return shader;
}

/**
 * Link a program. `attributes` fixes the attribute locations (name -> index).
 * Returns { program, u: { name: location } } with all active uniforms looked up.
 */
export function createProgram(gl, vertexSource, fragmentSource, attributes = {}) {
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertexSource));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragmentSource));
  for (const [name, index] of Object.entries(attributes)) gl.bindAttribLocation(program, index, name);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error('Program link error: ' + gl.getProgramInfoLog(program));
  }
  const u = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const name = gl.getActiveUniform(program, i).name.replace(/\[0\]$/, '');
    u[name] = gl.getUniformLocation(program, name);
  }
  return { program, u };
}

export function createTexture(gl, { width, height, internalFormat, format, type, filter = gl.NEAREST, data = null }) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

// ---- shader pieces shared by everything that is drawn into the scene -----------------------

/** Uniforms that every scene program has; set by Scene before each draw. */
export const SCENE_UNIFORMS = `
uniform mat4 uViewProj;
uniform vec3 uEye;
uniform vec2 uViewport;      // size of the render target in pixels
`;

/**
 * Fragment-shader helpers:
 *   peel()        depth peeling: drop everything that is not behind the previous layer
 *   cutAway(p)    true inside the wedge 0 < phi < uCut that the cut-away removes
 */
export const FRAGMENT_COMMON = `
uniform highp sampler2D uPrevDepth;
uniform int uLayer;
uniform float uCut;

void peel() {
  if (uLayer > 0) {
    float previous = texelFetch(uPrevDepth, ivec2(gl_FragCoord.xy), 0).r;
    if (gl_FragCoord.z <= previous + 4e-7) discard;
  }
}

bool cutAway(vec3 p) {
  if (uCut <= 0.0) return false;
  float a = atan(p.y, p.x);
  if (a < 0.0) a += 6.283185307179586;
  return a < uCut;
}
`;
