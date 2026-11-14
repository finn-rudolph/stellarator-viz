// Built-in example fields. Each one is nothing more than formulas plus parameter values, so
// choosing an example fills the formula fields in the panel, where it can be edited.
//
// Units: lengths in metres, B in tesla. Formulas are given in both coordinate systems;
// the (x, y, z) versions describe the same field.

// The stellarator examples are exact vacuum fields B = grad Phi built from Dommaschk's potentials
// (Comput. Phys. Commun. 40 (1986) 203): dommD(m, n, R, Z) and dommN(m, n, R, Z) solve Laplace's
// equation when multiplied by cos(m phi) or sin(m phi). Close to R = R0, Z = 0
//
//   sin(N phi) D_{N,2} + cos(N phi) N_{N,1}  ~  (rho^2 / 2) sin(2 theta - N phi)      (rotating ellipse, l = 2)
//   cos(N phi) D_{N,3} - sin(N phi) N_{N,2}  ~ -(rho^3 / 6) sin(3 theta - N phi)     (rotating triangle, l = 3)
//
// with (rho, theta) polar coordinates around the circle R = R0 in units of R0.

/** Rewrite a scalar formula from (R, phi, Z) to (x, y, z). */
const toCartesian = f => f
  .replace(/\bR\b/g, 'sqrt(x^2 + y^2)')
  .replace(/\bphi\b/g, 'atan2(y, x)')
  .replace(/\bZ\b/g, 'z');

const potential = cyl => ({ cyl: [cyl], cart: [toCartesian(cyl)] });

const COMMON = {
  B0: { value: 1, min: 0.2, max: 5, step: 0.1 },
  R0: { value: 1, min: 0.5, max: 3, step: 0.1 },
};

// poloidal flux function of the Solov'ev equilibrium, without the 1/R of A_phi = psi_P / R
const SOLOVEV = 'kappa*B0*R0^2/(2*q0) * ((R^2 - R0^2)^2/(4*R0^4) + R^2*Z^2/(kappa^2*R0^4))';
const SOLOVEV_XY = 'kappa*B0*R0^2/(2*q0) * ((x^2 + y^2 - R0^2)^2/(4*R0^4) + (x^2 + y^2)*z^2/(kappa^2*R0^4))';
// resonant m = 2, n = 1 perturbation of the poloidal flux
const KINK = 'delta*B0*(((R - R0)^2 - Z^2)*cos(phi) + 2*(R - R0)*Z*sin(phi))';
const KINK_XY = 'delta*B0*(((sqrt(x^2 + y^2) - R0)^2 - z^2)*x + 2*(sqrt(x^2 + y^2) - R0)*z*y)/sqrt(x^2 + y^2)';

export const PRESETS = [
  {
    id: 'l2',
    name: 'Classical stellarator, ℓ = 2',
    note: 'Vacuum field with an elliptical cross-section that rotates N/2 times per turn. ' +
      'The rotation of the ellipse alone produces the rotational transform.',
    mode: 'phi',
    formulas: potential(
      'B0*R0*(phi + eps*(sin(N*phi)*dommD(N, 2, R/R0, Z/R0) + cos(N*phi)*dommN(N, 1, R/R0, Z/R0)))'),
    params: {
      ...COMMON,
      eps: { value: 1.4, min: 0.4, max: 2.2, step: 0.05 },
      N: { value: 5, min: 3, max: 9, step: 1 },
    },
    axisGuess: ['R0', '0'], limit: '0.5*R0',
  },
  {
    id: 'l3',
    name: 'Classical stellarator, ℓ = 3',
    note: 'Triangular cross-section rotating N/3 times per turn. The rotational transform ' +
      'vanishes on the axis and grows towards the edge (strong shear).',
    mode: 'phi',
    formulas: potential(
      'B0*R0*(phi + eps*(cos(N*phi)*dommD(N, 3, R/R0, Z/R0) - sin(N*phi)*dommN(N, 2, R/R0, Z/R0)))'),
    params: {
      ...COMMON,
      eps: { value: 30, min: 10, max: 60, step: 1 },
      N: { value: 5, min: 3, max: 9, step: 1 },
    },
    axisGuess: ['R0', '0'], limit: '0.5*R0',
  },
  {
    id: 'dommaschk',
    name: 'Dommaschk five-period stellarator',
    note: 'The two-harmonic example from Dommaschk\'s paper: an ℓ = 2 field with an ℓ = 4 ' +
      'correction that gives the cross-section its D shape.',
    mode: 'phi',
    formulas: potential(
      'B0*R0*(phi + b2*(sin(5*phi)*dommD(5, 2, R/R0, Z/R0) + cos(5*phi)*dommN(5, 1, R/R0, Z/R0))' +
      ' + b4*sin(5*phi)*dommD(5, 4, R/R0, Z/R0))'),
    params: {
      ...COMMON,
      b2: { value: 1.4, min: 0.6, max: 2, step: 0.05 },
      b4: { value: 19.25, min: 0, max: 30, step: 0.25 },
    },
    axisGuess: ['R0', '0'], limit: '0.5*R0',
  },
  {
    id: 'tokamak',
    name: 'Tokamak (Solov\'ev equilibrium)',
    note: 'Axisymmetric field with plasma current, given directly by its components. ' +
      'q0 is the safety factor 1/ι on the axis, kappa the elongation.',
    mode: 'B',
    formulas: {
      cyl: [
        '-kappa*B0*R0^2/(2*q0) * 2*R*Z/(kappa^2*R0^4)',
        'B0*R0/R',
        'kappa*B0*R0^2/(2*q0) * ((R^2 - R0^2)/R0^4 + 2*Z^2/(kappa^2*R0^4))',
      ],
      cart: [
        '-kappa*B0*R0^2/(2*q0) * 2*x*z/(kappa^2*R0^4) - B0*R0*y/(x^2 + y^2)',
        '-kappa*B0*R0^2/(2*q0) * 2*y*z/(kappa^2*R0^4) + B0*R0*x/(x^2 + y^2)',
        'kappa*B0*R0^2/(2*q0) * ((x^2 + y^2 - R0^2)/R0^4 + 2*z^2/(kappa^2*R0^4))',
      ],
    },
    params: {
      ...COMMON,
      q0: { value: 1.1, min: 0.8, max: 3, step: 0.05 },
      kappa: { value: 1.6, min: 1, max: 2.2, step: 0.05 },
    },
    axisGuess: ['R0', '0'], limit: '0.32*R0',
  },
  {
    id: 'islands',
    name: 'Tokamak with magnetic islands',
    note: 'The same equilibrium as a vector potential, plus a small helical perturbation. ' +
      'It tears the surface with ι = 1/2 into a chain of two islands: move ψ across it.',
    mode: 'A',
    formulas: {
      cyl: ['0', `(${SOLOVEV} + ${KINK})/R`, '-B0*R0*log(R/R0)'],
      cart: [
        `-y*(${SOLOVEV_XY} + ${KINK_XY})/(x^2 + y^2)`,
        `x*(${SOLOVEV_XY} + ${KINK_XY})/(x^2 + y^2)`,
        '-B0*R0*log(sqrt(x^2 + y^2)/R0)',
      ],
    },
    params: {
      ...COMMON,
      q0: { value: 1.6, min: 1, max: 3, step: 0.05 },
      kappa: { value: 1.6, min: 1, max: 2.2, step: 0.05 },
      delta: { value: 0.001, min: 0, max: 0.004, step: 0.0001 },
    },
    axisGuess: ['R0', '0'], limit: '0.29*R0',
  },
];

/** Panel state for a preset: { coords, mode, formulas: { cyl, cart }, params, axisGuess, limit }. */
export function presetSpec(preset, coords = 'cyl') {
  const params = {};
  for (const [name, p] of Object.entries(preset.params)) params[name] = p.value;
  return {
    coords, mode: preset.mode,
    formulas: preset.formulas[coords].slice(),
    params,
    axisGuess: preset.axisGuess.slice(),
    limit: preset.limit,
  };
}
