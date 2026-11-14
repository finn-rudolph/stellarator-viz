// Colour maps, both from matplotlib:
//   "plasma"   for the field strength in the 3D view, from dark blue to bright yellow
//   "viridis"  for telling the field lines of the Poincare section apart

import { createTexture } from './gl.js';

// a map at 33 equally spaced positions; values in between are interpolated linearly
const table = colours => colours.map(hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255));

export const PLASMA = table([
  '0d0887', '220690', '310597', '3f049c', '4c02a1', '5901a5', '6600a7', '7201a8', '7e03a8', '8a09a5', '9511a1',
  'a01a9c', 'aa2395', 'b32c8e', 'bc3587', 'c43e7f', 'cc4778', 'd35171', 'da5a6a', 'e06363', 'e66c5c', 'eb7655',
  'f0804e', 'f58b47', 'f89540', 'fba139', 'fdac33', 'feb82c', 'fdc527', 'fcd225', 'f8df25', 'f4ed27', 'f0f921',
]);

export const VIRIDIS = table([
  '440154', '470d60', '48186a', '482374', '472d7b', '453781', '424086', '3e4989', '3b528b', '375b8d', '33638d',
  '2f6b8e', '2c728e', '297a8e', '26828e', '23898e', '21918c', '1f988b', '1fa088', '22a785', '28ae80', '32b67a',
  '3fbc73', '4ec36b', '5ec962', '70cf57', '84d44b', '98d83e', 'addc30', 'c2df23', 'd8e219', 'ece51b', 'fde725',
]);

/** Colour for t in [0, 1] as [r, g, b] in 0..1. */
export function colorAt(t, map = PLASMA) {
  const x = Math.min(Math.max(t, 0), 1) * (map.length - 1);
  const i = Math.min(Math.floor(x), map.length - 2), f = x - i;
  return [0, 1, 2].map(c => map[i][c] * (1 - f) + map[i + 1][c] * f);
}

/** The plasma map as a 256 x 1 texture. */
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

/** A map, or the part of it between range[0] and range[1], as a CSS gradient for a colour bar. */
export function colormapGradient(direction = 'to right', map = PLASMA, range = [0, 1], steps = 24) {
  const stops = [];
  for (let i = 0; i <= steps; i++) {
    const [r, g, b] = colorAt(range[0] + (range[1] - range[0]) * i / steps, map);
    stops.push(`rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)}) ${(100 * i / steps).toFixed(1)}%`);
  }
  return `linear-gradient(${direction}, ${stops.join(', ')})`;
}
