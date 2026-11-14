// Random dash patterns for the field lines: one row per line.
//
// Along a row, dashes and gaps alternate. Their lengths are independent samples from two log-normal
// distributions,
//
//     length = median * exp(sigma * z),    z standard normal, redrawn while |z| > CUTOFF.
//
// Log-normal because lengths are positive and are compared by ratio: a dash twice as long as the
// median is as likely as one half as long, and there are no dashes of nearly zero length (an
// exponential distribution would give mostly those). The cut-off removes the rare extremes.
//
// Each row is PATTERN_LENGTH long, then repeats, and starts at a random place, so that the rows do
// not line up anywhere.

import { mulberry32, gaussian } from '../math/random.js';

export const PATTERN_LENGTH = 12;   // in major radii: more than one turn of a field line, so that no line
                                    // shows the same stretch of its row twice
export const CUTOFF = 2;            // in sigma: lengths stay within a factor exp(CUTOFF * sigma) of the median
const TEXELS_PER_GAP = 3;           // resolution of the lookup table: texels across the shortest gap
const MAX_WIDTH = 4096;             // of the lookup table (a texture)

/**
 * @param rows    number of rows (field lines)
 * @param dash    median dash length (major radii)
 * @param gap     median gap length (major radii)
 * @param sigma   spread of both: standard deviation of log(length)
 * @param seed    for the random numbers
 * @returns { length, rows, dashes, width, data }
 *   dashes[r]: the dashes of row r in order, as [start, end] in units of `length`; 0 <= start < 1, and
 *              the last one may reach beyond 1 (it continues at the beginning of the row)
 *   data:      lookup table for the shader, `width` texels per row, 2 numbers per texel: start and end
 *              of the dash nearest to the texel, shifted by -1, 0 or 1 to lie next to it
 */
export function dashPattern({ rows, dash, gap, sigma, seed }) {
  const random = mulberry32(seed);
  const sample = median => {
    let z;
    do z = gaussian(random); while (Math.abs(z) > CUTOFF);
    return median * Math.exp(sigma * z);
  };

  const dashes = [];
  let shortestGap = 1;
  for (let r = 0; r < rows; r++) {
    // dash and gap lengths until the row is full
    const lengths = [];
    let total = 0;
    while (total < PATTERN_LENGTH) {
      const d = sample(dash), g = sample(gap);
      lengths.push(d, g);
      total += d + g;
    }
    // squeeze the row to exactly one pattern length (all lengths by the same factor, a few per
    // cent at most), and start it at a random place
    const list = [];
    let x = random();
    for (let k = 0; k < lengths.length; k += 2) {
      list.push([x, x + lengths[k] / total]);
      x += (lengths[k] + lengths[k + 1]) / total;
      if (x >= 1) x -= 1;
      shortestGap = Math.min(shortestGap, lengths[k + 1] / total);
    }
    list.sort((a, b) => a[0] - b[0]);
    dashes.push(list);
  }

  // Lookup table. Each dash owns the texels from the middle of the gap before it to the middle of
  // the gap after it. With several texels per gap, a point in a dash or at its edge always finds
  // that dash.
  const width = Math.min(MAX_WIDTH, 2 ** Math.ceil(Math.log2(TEXELS_PER_GAP / shortestGap)));
  const data = new Float32Array(2 * width * rows);
  dashes.forEach((list, r) => {
    const n = list.length;
    for (let k = 0; k < n; k++) {
      const [start, end] = list[k];
      const previousEnd = k > 0 ? list[k - 1][1] : list[n - 1][1] - 1;      // the row is a circle
      const nextStart = k < n - 1 ? list[k + 1][0] : list[0][0] + 1;
      // the texels whose centres lie between the two middles
      const from = Math.ceil(0.5 * (previousEnd + start) * width - 0.5);
      const to = Math.ceil(0.5 * (end + nextStart) * width - 0.5);
      for (let i = from; i < to; i++) {
        const turn = Math.floor(i / width);                // -1, 0 or 1: texels beyond either end of the row
        const o = 2 * (r * width + i - turn * width);
        data[o] = start - turn;
        data[o + 1] = end - turn;
      }
    }
  });
  return { length: PATTERN_LENGTH, rows, dashes, width, data };
}
