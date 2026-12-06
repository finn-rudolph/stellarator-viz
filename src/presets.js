// Built-in example fields. Each one is nothing more than formulas plus parameter values, so
// choosing an example fills the formula fields in the panel, where it can be edited.
//
// Units: lengths in metres, B in tesla. Formulas are given in both coordinate systems;
// the (x, y, z) versions describe the same field. `definitions` are auxiliary quantities the
// formulas use, one "name = formula" per line.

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

// The two families of exact three-dimensional equilibria of M. Landreman, "Analytic toroidal 3D
// MHD equilibria and steady Euler flows with invariant surfaces" (2026). Both are given in the
// paper in Cartesian components and in its normalisation (lengths and B of order one).
//
// Family with iota = 2, eqs. (2.1)-(2.2):
//     B = ((2 z x - (a/b) F y)/s, (2 z y + (b/a) F x)/s, 1 - s),
//     a = sqrt(1 + eps), b = sqrt(1 - eps), s = x^2/a^2 + y^2/b^2, F = sqrt(1 - (1 - s)^2 - 4 z^2).
// In cylindrical components, with s = R^2 (1 - eps cos 2 phi)/(1 - eps^2):
//     B_R = R (2 Z - eps F sin 2 phi / (a b))/s,   B_phi = a b F / R,   B_Z = 1 - s.
//
// Family with shear, eqs. (3.1)-(3.2), written with complex numbers there:
//     omega = x + i y,  K = conj(omega) sqrt(1 + eps/conj(omega)^2),  Xi = omega K + pi/2 - S,
//     B_x + i B_y = i exp(-i lambda z) sin(Xi) / (2 K),   B_z = Re(exp(-i lambda z) cos(Xi)) / lambda.
// In real terms: omega K = sigma + i nu is the square root with positive real part of
// P + i Q = R^4 + eps omega^2, so sigma = sqrt((|P + i Q| + P)/2) and nu = Q/(2 sigma). With
// xi = sigma - S,  sin(Xi) = c - i d  and  (c - i d)(sigma - i nu) = A - i D  as defined below,
// and 1/K = omega (sigma - i nu)/|P + i Q|, which gives the components.
const SHEARED = `w = sqrt(P^2 + Q^2)
sigma = sqrt((w + P)/2)
nu = Q/(2*sigma)
xi = sigma - S
c = cos(xi)*cosh(nu)
d = sin(xi)*sinh(nu)
A = c*sigma - d*nu
D = c*nu + d*sigma`;
const SHEARED_Z = v => `-(sin(xi)*cosh(nu)*cos(lambda*${v}) + cos(xi)*sinh(nu)*sin(lambda*${v}))/lambda`;
const SHEARED_P_CYL = 'P = R^4 + eps*R^2*cos(2*phi)\nQ = eps*R^2*sin(2*phi)';
const SHEARED_P_XY = 'P = (x^2 + y^2)^2 + eps*(x^2 - y^2)\nQ = 2*eps*x*y';
const SHEARED_E = 'E1 = (A*x + D*y)*cos(lambda*z) + (A*y - D*x)*sin(lambda*z)\n' +
  'E2 = (A*y - D*x)*cos(lambda*z) - (A*x + D*y)*sin(lambda*z)';

// Perturbation of the field with shear: the poloidal field (B_R, B_Z) = (-d chi/dZ, d chi/dR)/R of
//     chi = (delta/2) r^2 U,   r^2 = (R - R0)^2 + Z^2,   r U = (R - R0) cos(beta phi) + Z sin(beta phi),
// that is (delta/2) r^2 cos(theta - beta phi) with theta the angle around the circle R = R0, Z = 0.
// It is divergence-free for any beta, and periodic in phi for whole numbers beta.
const PERTURBATION = v => `r = sqrt(${v}^2 + (R - R0)^2)\nU = ((R - R0)*cos(bphi) + ${v}*sin(bphi))/r`;
const PERTURBATION_Z = 'delta/(2*R)*((R - R0)*U + r*cos(bphi))';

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
  {
    id: 'closed',
    name: 'Analytic 3D equilibrium, closed field lines (Landreman)',
    note: 'Exact equilibrium with pressure and without any symmetry. Every field line closes after ' +
      'one turn: ι = 2 in the paper, −2 here, where the poloidal angle is counted the other way ' +
      'round. The surfaces shown are those of constant pressure, and the Poincaré section has one ' +
      'dot per field line.',
    mode: 'B',
    formulas: {
      cyl: ['R*(2*Z - eps*F*sin(2*phi)/sqrt(1 - eps^2))/s', 'sqrt(1 - eps^2)*F/R', '1 - s'],
      cart: ['(2*z*x - (a/b)*F*y)/s', '(2*z*y + (b/a)*F*x)/s', '1 - s'],
    },
    definitions: {
      cyl: 's = R^2*(1 - eps*cos(2*phi))/(1 - eps^2)\nF = sqrt(1 - (1 - s)^2 - 4*Z^2)',
      cart: 'a = sqrt(1 + eps)\nb = sqrt(1 - eps)\ns = x^2/a^2 + y^2/b^2\nF = sqrt(1 - (1 - s)^2 - 4*z^2)',
    },
    params: { eps: { value: 0.5, min: 0.05, max: 0.8, step: 0.05 } },
    // the axis is at R = sqrt(1 - eps^2); surfaces exist out to where F vanishes, look less far
    axisGuess: ['sqrt(1 - eps^2)', '0'], limit: '0.4*(1 - eps)',
  },
  {
    id: 'sheared',
    name: 'Analytic 3D equilibrium with shear (Landreman)',
    note: 'Exact equilibrium with pressure whose rotational transform varies from surface to ' +
      'surface (2.29 on the axis in the paper, with the opposite sign here). The magnetic axis is ' +
      'a planar ellipse: S sets its size, eps its elongation, lambda the inverse height of the ' +
      'surfaces.',
    mode: 'B',
    formulas: {
      cyl: [
        'R*(A*sin(lambda*Z) + D*cos(lambda*Z))/(2*w)',
        'R*(A*cos(lambda*Z) - D*sin(lambda*Z))/(2*w)',
        SHEARED_Z('Z'),
      ],
      cart: ['-E2/(2*w)', 'E1/(2*w)', SHEARED_Z('z')],
    },
    definitions: {
      cyl: `${SHEARED_P_CYL}\n${SHEARED}`,
      cart: `${SHEARED_P_XY}\n${SHEARED}\n${SHEARED_E}`,
    },
    params: {
      eps: { value: 2, min: 0.1, max: 3, step: 0.1 },
      S: { value: 1, min: 0.7, max: 2, step: 0.05 },
      lambda: { value: 2, min: 0.5, max: 4, step: 0.1 },
    },
    // the axis is the ellipse sigma = S; look out to the surface psi = 1/8, where sigma = S + pi/6
    axisGuess: ['sqrt((sqrt(4*S^2 + eps^2) - eps)/2)', '0'],
    limit: 'sqrt((sqrt(4*(S + pi/6)^2 + eps^2) - eps)/2) - sqrt((sqrt(4*S^2 + eps^2) - eps)/2)',
  },
  {
    id: 'perturbed',
    name: 'Perturbed field with shear (Landreman)',
    note: 'A perturbed version of Landreman\'s magnetic field with shear (the example above). The ' +
      'perturbation, of strength delta, is a poloidal field around the circle R = R0, Z = 0 whose ' +
      'direction turns beta times per turn around the torus. With these values it splits the ' +
      'surface with ι = −12/5 into a chain of five islands.',
    mode: 'B',
    formulas: {
      cyl: [
        'R*(A*sin(lambda*Z) + D*cos(lambda*Z))/(2*w) - delta/(2*R)*(Z*U + r*sin(bphi))',
        'R*(A*cos(lambda*Z) - D*sin(lambda*Z))/(2*w)',
        `${SHEARED_Z('Z')} + ${PERTURBATION_Z}`,
      ],
      cart: [
        '-E2/(2*w) - delta*x*(z*U + r*sin(bphi))/(2*R^2)',
        'E1/(2*w) - delta*y*(z*U + r*sin(bphi))/(2*R^2)',
        `${SHEARED_Z('z')} + ${PERTURBATION_Z}`,
      ],
    },
    definitions: {
      cyl: `${SHEARED_P_CYL}\n${SHEARED}\n${PERTURBATION('Z')}\nbphi = beta*phi`,
      cart: `${SHEARED_P_XY}\n${SHEARED}\n${SHEARED_E}\nR = sqrt(x^2 + y^2)\n${PERTURBATION('z')}\n` +
        'bphi = beta*atan2(y, x)',
    },
    params: {
      eps: { value: 2, min: 0.1, max: 3, step: 0.1 },
      S: { value: 1, min: 0.7, max: 2, step: 0.05 },
      lambda: { value: 2, min: 0.5, max: 4, step: 0.1 },
      delta: { value: 0.065, min: 0, max: 0.2, step: 0.005 },
      R0: { value: 1, min: 0.5, max: 2, step: 0.05 },
      beta: { value: 2, min: -4, max: 4, step: 1 },
    },
    axisGuess: ['sqrt((sqrt(4*S^2 + eps^2) - eps)/2)', '0'],
    limit: 'sqrt((sqrt(4*(S + pi/6)^2 + eps^2) - eps)/2) - sqrt((sqrt(4*S^2 + eps^2) - eps)/2)',
  },
];

/** What the panel sends for a preset: { coords, mode, formulas, definitions, params, axisGuess, limit }. */
export function presetSpec(preset, coords = 'cyl') {
  const params = {};
  for (const [name, p] of Object.entries(preset.params)) params[name] = p.value;
  return {
    coords, mode: preset.mode,
    formulas: preset.formulas[coords].slice(),
    definitions: preset.definitions?.[coords] || '',
    params,
    axisGuess: preset.axisGuess.slice(),
    limit: preset.limit,
  };
}
