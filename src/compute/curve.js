// Interpolation along a closed curve given by points at sorted, non-uniform parameter values
// ts[0] <= ts[1] <= ... < 1 (periodic with period 1).

/** Largest a with ts[a] <= t, or n - 1 if t lies before ts[0] (i.e. in the wrap-around interval). */
function locate(ts, n, t) {
  if (t < ts[0]) return n - 1;
  let lo = 0, hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ts[mid] <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}

const x = new Float64Array(4);

/**
 * Cubic (4-point Lagrange) interpolation at parameter t: fills pos[0..3] with the sorted positions
 * of the four neighbouring nodes and w[0..3] with their weights.
 */
export function cubicWeights(ts, n, t, pos, w) {
  const a = locate(ts, n, t);
  const tq = t < ts[0] ? t + 1 : t;
  for (let m = 0; m < 4; m++) {
    let p = a - 1 + m, shift = 0;
    if (p < 0) { p += n; shift = -1; } else if (p >= n) { p -= n; shift = 1; }
    pos[m] = p;
    x[m] = ts[p] + shift;
  }
  const d01 = x[0] - x[1], d02 = x[0] - x[2], d03 = x[0] - x[3];
  const d12 = x[1] - x[2], d13 = x[1] - x[3], d23 = x[2] - x[3];
  const tiny = 1e-13;
  if (d01 > -tiny || d12 > -tiny || d23 > -tiny) {
    // coincident nodes: fall back to linear interpolation between the two inner ones
    const u = d12 < -tiny ? (tq - x[1]) / -d12 : 0.5;
    w[0] = 0; w[1] = 1 - u; w[2] = u; w[3] = 0;
    return;
  }
  const e0 = tq - x[0], e1 = tq - x[1], e2 = tq - x[2], e3 = tq - x[3];
  w[0] = (e1 * e2 * e3) / (d01 * d02 * d03);
  w[1] = (e0 * e2 * e3) / (-d01 * d12 * d13);
  w[2] = (e0 * e1 * e3) / (d02 * d12 * d23);
  w[3] = (e0 * e1 * e2) / (-d03 * d13 * d23);
}

/**
 * Resample the closed curve through the points (data[stride*k + offset], data[stride*k + offset + 1]),
 * k = order[a], at N equally spaced parameter values (a/N + shift). Writes (R, Z) pairs into out.
 */
export function resampleCurve(data, stride, offset, order, ts, n, N, shift, out, outOffset = 0) {
  const pos = new Int32Array(4), w = new Float64Array(4);
  for (let i = 0; i < N; i++) {
    let t = i / N + shift;
    t -= Math.floor(t);
    cubicWeights(ts, n, t, pos, w);
    let R = 0, Z = 0;
    for (let m = 0; m < 4; m++) {
      const o = stride * order[pos[m]] + offset;
      R += w[m] * data[o];
      Z += w[m] * data[o + 1];
    }
    out[outOffset + 2 * i] = R;
    out[outOffset + 2 * i + 1] = Z;
  }
}
