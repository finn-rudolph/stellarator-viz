// Where no flux surface exists (islands, chaos, or a field line that does not fill its surface),
// show the field line itself: points on it at random toroidal angles.

import { TWO_PI } from './trace.js';

/** Small deterministic random number generator, so that the same psi always gives the same cloud. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Follow the field line from (R0, Z0) for `turns` turns and sample it at `count` random angles
 * spread uniformly over the whole path.
 * Returns { count, positions (x, y, z), bmag }, truncated if the line is lost on the way.
 */
export function buildCloud(ctx, R0, Z0, turns, count, seed) {
  const { tracer } = ctx;
  const evalB = ctx.field.B;
  const random = mulberry32(seed);
  const angles = new Float64Array(count);
  for (let i = 0; i < count; i++) angles[i] = random() * turns * TWO_PI;
  angles.sort();

  const positions = new Float32Array(3 * count);
  const bmag = new Float32Array(count);
  const pt = new Float64Array(2), b = new Float64Array(3);
  let next = 0, turn = 0;

  if (!tracer.start(R0, Z0, 0)) return { count: 0, positions, bmag };
  const saved = tracer.onStep;
  tracer.onStep = (x0, x1) => {
    const end = turn * TWO_PI + x1;
    while (next < count && angles[next] <= end) {
      const phi = Math.max(x0, angles[next] - turn * TWO_PI);
      tracer.dense(phi, pt);
      evalB(pt[0], phi, pt[1], b);
      positions[3 * next] = pt[0] * Math.cos(phi);
      positions[3 * next + 1] = pt[0] * Math.sin(phi);
      positions[3 * next + 2] = pt[1];
      bmag[next] = Math.hypot(b[0], b[1], b[2]);
      next++;
    }
  };
  for (turn = 0; turn < turns; turn++) {
    if (!tracer.advanceTo(TWO_PI)) break;
    tracer.rebase();
  }
  tracer.onStep = saved;
  return { count: next, positions: positions.subarray(0, 3 * next), bmag: bmag.subarray(0, next) };
}
