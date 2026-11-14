// Colour map for the field strength: matplotlib's "plasma", restricted to the range set in
// config.js (violet to orange), so that white dashes stay readable everywhere.

import { COLORMAP_RANGE } from '../../config.js';
import { createTexture } from './gl.js';

// plasma at 33 equally spaced positions; values in between are interpolated linearly
const PLASMA = [
  '0d0887', '220690', '310597', '3f049c', '4c02a1', '5901a5', '6600a7', '7201a8', '7e03a8', '8a09a5', '9511a1',
  'a01a9c', 'aa2395', 'b32c8e', 'bc3587', 'c43e7f', 'cc4778', 'd35171', 'da5a6a', 'e06363', 'e66c5c', 'eb7655',
  'f0804e', 'f58b47', 'f89540', 'fba139', 'fdac33', 'feb82c', 'fdc527', 'fcd225', 'f8df25', 'f4ed27', 'f0f921',
].map(hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255));

/** Colour for t in [0, 1] as [r, g, b] in 0..1. */
export function colorAt(t) {
  const [lo, hi] = COLORMAP_RANGE;
  const x = (lo + (hi - lo) * Math.min(Math.max(t, 0), 1)) * (PLASMA.length - 1);
  const i = Math.min(Math.floor(x), PLASMA.length - 2), f = x - i;
  return [0, 1, 2].map(c => PLASMA[i][c] * (1 - f) + PLASMA[i + 1][c] * f);
}

/** The map as a 256 x 1 texture. */
export function colormapTexture(gl) {
  const n = 256, data = new Uint8Array(4 * n);
  for (let i = 0; i < n; i++) {
    const [r, g, b] = colorAt(i / (n - 1));
    data.set([Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), 255], 4 * i);
  }
  return createTexture(gl, {
    width: n, height: 1, internalFormat: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE,
    filter: gl.LINEAR, data,
  });
}

/** The map as a CSS gradient, for the colour bar. */
export function colormapGradient(direction = 'to right', steps = 24) {
  const stops = [];
  for (let i = 0; i <= steps; i++) {
    const [r, g, b] = colorAt(i / steps);
    stops.push(`rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)}) ${(100 * i / steps).toFixed(1)}%`);
  }
  return `linear-gradient(${direction}, ${stops.join(', ')})`;
}
