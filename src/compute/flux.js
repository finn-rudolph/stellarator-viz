// Toroidal flux through a cross-section of a flux surface at phi = 0:
//
//     Psi_T = ∫∫ B_phi dR dZ ,        psi = Psi_T / (2 pi)
//
// The cross-section is a closed polygon. It is split into a fan of triangles around the magnetic
// axis; each is integrated with a Gauss rule (3 points along the ray from the axis, 2 across),
// with signed areas so that non-convex cross-sections (beans) come out right.

const S35 = Math.sqrt(3 / 5);
const RADIAL = [[0.5 * (1 - S35), 5 / 18], [0.5, 8 / 18], [0.5 * (1 + S35), 5 / 18]];
const S13 = 1 / Math.sqrt(3);
const ACROSS = [[0.5 * (1 - S13), 0.5], [0.5 * (1 + S13), 0.5]];

/** Signed flux of B_phi through the polygon made of every `step`-th point of ring (R, Z pairs). */
function polygonFlux(evalB, ring, N, step, axisR, axisZ) {
  const b = new Float64Array(3);
  let total = 0;
  for (let i = 0; i < N; i += step) {
    const j = (i + step) % N;
    const ux = ring[2 * i] - axisR, uz = ring[2 * i + 1] - axisZ;
    const vx = ring[2 * j] - axisR, vz = ring[2 * j + 1] - axisZ;
    const cross = ux * vz - uz * vx;           // twice the signed triangle area
    let sum = 0;
    for (const [u, wu] of RADIAL) {
      for (const [v, wv] of ACROSS) {
        const R = axisR + u * ((1 - v) * ux + v * vx);
        const Z = axisZ + u * ((1 - v) * uz + v * vz);
        evalB(R, 0, Z, b);
        sum += wu * wv * u * b[1];
      }
    }
    total += sum * cross;
  }
  return total;
}

/**
 * psi = |Psi_T| / (2 pi) for the closed curve `ring` (N points, N even, equally spaced in the
 * curve parameter). The polygon cuts the corners of the true curve, an error proportional to
 * 1/N^2, which is removed by combining the results for N and N/2 points.
 */
export function fluxLabel(evalB, ring, N, axisR, axisZ) {
  const fine = polygonFlux(evalB, ring, N, 1, axisR, axisZ);
  const coarse = polygonFlux(evalB, ring, N, 2, axisR, axisZ);
  return Math.abs((4 * fine - coarse) / 3) / (2 * Math.PI);
}
