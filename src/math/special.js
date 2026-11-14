// Special functions available in field formulas.

/** Modified Bessel function of the first kind, I_n(x), for integer order n. */
export function besselI(n, x) {
  n = Math.abs(Math.round(n));
  const h = 0.5 * x;
  let term = 1;
  for (let i = 1; i <= n; i++) term *= h / i;          // (x/2)^n / n!
  let sum = term;
  const q = h * h;
  for (let k = 1; k < 2000; k++) {
    term *= q / (k * (k + n));
    sum += term;
    if (Math.abs(term) <= 1e-17 * Math.abs(sum)) break;
  }
  return sum;
}

// ---- Dommaschk potentials ----------------------------------------------------------------
//
// W. Dommaschk, Comput. Phys. Commun. 40 (1986) 203: exact solutions of Laplace's equation in
// cylindrical coordinates (R, phi, Z), usable around R = 1:
//
//     V_{m,l} = (a cos m phi + b sin m phi) D_{m,l}(R,Z) + (c cos m phi + d sin m phi) N_{m,l-1}(R,Z)
//
//     D_{m,n}(R,Z) = sum_{k=0}^{floor(n/2)}  Z^(n-2k)/(n-2k)!  C^D_{m,k}(R)       (same for N)
//
// Putting this into Laplace's equation gives   L C_k = -C_{k-1},   L = d^2/dR^2 + (1/R) d/dR - m^2/R^2,
// with L C_0 = 0.  The two families are fixed by conditions on the cylinder R = 1:
//
//     C^D_{m,k}(1) = delta_{k0},  dC^D_{m,k}/dR (1) = 0        ("Dirichlet")
//     C^N_{m,k}(1) = 0,           dC^N_{m,k}/dR (1) = delta_{k0} ("Neumann")
//
// so D_{m,0} = (R^m + R^-m)/2 and N_{m,0} = (R^m - R^-m)/(2m).  Each C_k is a finite sum of terms
// c R^p (ln R)^q with q = 0 or 1; we build them exactly from the recurrence instead of using the
// closed-form coefficient tables.

const radialCache = new Map();

function addTerm(map, p, q, c) {
  if (c === 0) return;
  const key = p + ',' + q;
  const v = (map.get(key) || 0) + c;
  if (v === 0) map.delete(key); else map.set(key, v);
}

/** Particular solution u of  L u = -(prev). */
function invertL(prev, m) {
  const u = new Map();
  for (const [key, c0] of prev) {
    const [e, q] = key.split(',').map(Number);
    const c = -c0;
    const p = e + 2;                     // L lowers the exponent by 2
    const den = p * p - m * m;
    if (q === 0) {
      if (den !== 0) addTerm(u, p, 0, c / den);
      else if (p !== 0) addTerm(u, p, 1, c / (2 * p));       // L(R^p ln R) = 2p R^(p-2) when p = +-m
      else throw new Error('Dommaschk: unexpected resonance');
    } else {
      if (den === 0) throw new Error('Dommaschk: unexpected resonance');
      // L(R^p ln R) = den R^(p-2) ln R + 2p R^(p-2)
      addTerm(u, p, 1, c / den);
      addTerm(u, p, 0, -2 * p * c / (den * den));
    }
  }
  return u;
}

/** C^D_{m,k} or C^N_{m,k} for k = 0..kmax, each as a Map "p,q" -> coefficient of R^p (ln R)^q. */
function radialFunctions(type, m, kmax) {
  const id = type + m;
  let list = radialCache.get(id);
  if (!list) {
    const c0 = new Map();
    if (type === 'D') {
      if (m > 0) { addTerm(c0, m, 0, 0.5); addTerm(c0, -m, 0, 0.5); } else addTerm(c0, 0, 0, 1);
    } else {
      if (m > 0) { addTerm(c0, m, 0, 0.5 / m); addTerm(c0, -m, 0, -0.5 / m); } else addTerm(c0, 0, 1, 1);
    }
    list = [c0];
    radialCache.set(id, list);
  }
  while (list.length <= kmax) {
    const u = invertL(list[list.length - 1], m);
    // value and slope of u at R = 1
    let u1 = 0, du1 = 0;
    for (const [key, c] of u) {
      const [p, q] = key.split(',').map(Number);
      if (q === 0) { u1 += c; du1 += c * p; } else du1 += c;
    }
    // add the homogeneous solution that makes value and slope vanish at R = 1
    if (m > 0) {
      addTerm(u, m, 0, 0.5 * (-u1 - du1 / m));
      addTerm(u, -m, 0, 0.5 * (-u1 + du1 / m));
    } else {
      addTerm(u, 0, 0, -u1);
      addTerm(u, 0, 1, -du1);
    }
    list.push(u);
  }
  return list;
}

const factorial = n => { let f = 1; for (let i = 2; i <= n; i++) f *= i; return f; };

/**
 * Dommaschk's D_{m,n}(R,Z) (type 'D') or N_{m,n}(R,Z) (type 'N') as a list of terms
 * { c, p, q, j }, each standing for  c * R^p * (ln R)^q * Z^j.
 */
export function dommaschkTerms(type, m, n) {
  if (!Number.isInteger(m) || !Number.isInteger(n) || m < 0) {
    throw new Error(`domm${type}: the first two arguments must be integers (m >= 0)`);
  }
  if (n < 0) return [];
  const kmax = Math.floor(n / 2);
  const radial = radialFunctions(type, m, kmax);
  const terms = [];
  for (let k = 0; k <= kmax; k++) {
    const j = n - 2 * k;
    const f = 1 / factorial(j);
    for (const [key, c] of radial[k]) {
      const [p, q] = key.split(',').map(Number);
      terms.push({ c: c * f, p, q, j });
    }
  }
  return terms;
}

/** Direct numerical evaluation (used by tests). */
export function dommaschkValue(type, m, n, R, Z) {
  let s = 0;
  const lnR = Math.log(R);
  for (const t of dommaschkTerms(type, m, n)) {
    s += t.c * Math.pow(R, t.p) * (t.q ? lnR : 1) * Math.pow(Z, t.j);
  }
  return s;
}
