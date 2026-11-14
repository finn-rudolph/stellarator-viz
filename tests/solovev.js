// The Solov'ev tokamak, a field with known answers, for the tests.
//
//   poloidal flux   psi_P = C [ (R^2 - R0^2)^2 / (4 R0^4) + R^2 Z^2 / (kappa^2 R0^4) ],  C = kappa B0 R0^2 / (2 q0)
//   B = grad psi_P x grad phi + (B0 R0 / R) e_phi
//
// Known: field lines stay on psi_P = const; iota on the axis is 1/q0; the toroidal flux inside a
// surface is B0 R0 ∫∫ dR dZ / R over the region psi_P <= c, a one-dimensional integral.
import { TWO_PI } from '../src/compute/trace.js';
import { PRESETS, presetSpec } from '../src/presets.js';

export const spec = presetSpec(PRESETS.find(p => p.id === 'tokamak'));
export const { B0, R0, q0, kappa } = spec.params;
const C = kappa * B0 * R0 * R0 / (2 * q0);

export const psiP = (R, Z) => C * ((R * R - R0 * R0) ** 2 / (4 * R0 ** 4) + R * R * Z * Z / (kappa * kappa * R0 ** 4));

/**
 * psi = Psi_T / 2 pi inside the surface psi_P = c, by the substitution R^2 = R0^2 (1 + 2 sqrt(c/C) sin t),
 * t from -pi/2 to pi/2. With tMax = 0 only the part inboard of the axis (R < R0) is counted.
 */
export function exactPsi(c, n = 20000, tMax = Math.PI / 2) {
  const a = 2 * Math.sqrt(c / C);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = -Math.PI / 2 + (i + 0.5) * Math.PI / n;
    if (t > tMax) break;
    const R2 = R0 * R0 * (1 + a * Math.sin(t)), R = Math.sqrt(R2);
    const zMax = kappa * R0 * R0 / R * Math.sqrt(c / C) * Math.cos(t);
    const dR = R0 * R0 * a * Math.cos(t) / (2 * R) * (Math.PI / n);
    sum += 2 * zMax / R * dR;
  }
  return B0 * R0 * sum / TWO_PI;
}
