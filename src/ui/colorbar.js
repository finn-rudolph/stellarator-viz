// Colour bar for the field strength, using the same colour map as the surface.

import { colormapGradient } from '../render/colormap.js';

export function setupColorbar(gradientElement) {
  gradientElement.style.background = colormapGradient('to right');
}

/** range: [min, max] of |B| in tesla (fixed per field, so the psi slider does not rescale colours). */
export function updateColorbar(range) {
  const digits = v => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3));
  document.getElementById('b-min').textContent = digits(range[0]);
  document.getElementById('b-max').textContent = digits(range[1]);
}
