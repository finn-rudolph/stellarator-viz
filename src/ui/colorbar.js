// Colour bars: for the field strength, in the colour map of the surface, and for the field lines
// of the Poincare section.

import { SECTION_COLOR_RANGE } from '../../config.js';
import { colormapGradient, VIRIDIS } from '../render/colormap.js';

export function setupColorbar(gradientElement) {
  gradientElement.style.background = colormapGradient('to right');
}

/** The colours of the field lines in the Poincare section, from the magnetic axis outwards. */
export function setupSectionLegend(gradientElement) {
  gradientElement.style.background = colormapGradient('to right', VIRIDIS, SECTION_COLOR_RANGE);
}

/** range: [min, max] of |B| in tesla (fixed per field, so the psi slider does not rescale colours). */
export function updateColorbar(range) {
  const digits = v => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3));
  document.getElementById('b-min').textContent = digits(range[0]);
  document.getElementById('b-max').textContent = digits(range[1]);
}
