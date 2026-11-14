# Stellarator field explorer

Interactive 3D view of the flux surfaces and field lines of a toroidal magnetic field.
Plain JavaScript modules and WebGL2: no libraries, no build step.

## Run

```
python3 -m http.server 8000
```

then open <http://localhost:8000> in Chrome. (The page has to come from a server: browsers do not
load JavaScript modules or workers from `file://`.) The fonts are loaded from Google Fonts; without
a connection the page falls back to the system sans-serif.

Optional URL parameters: `?preset=l2|l3|dommaschk|tokamak|islands`, `&coords=cyl|cart`,
`&psi=0..1` (fraction of the largest ψ), `&cut=<degrees>`, `&field=0`.

## Using it

| | |
|---|---|
| Drag left/right | rotate about the Z axis |
| Drag up/down | tilt about the horizontal axis parallel to the screen (stops at the poles) |
| Wheel, two-finger scroll, pinch | zoom |
| Double-click | reset the view |

**Magnetic field.** Choose an example or type a field. The field can be given in (R, φ, Z) or
(x, y, z), in one of three ways:

- components of **B**,
- a scalar potential Φ, with **B** = ∇Φ (a vacuum field if Φ is harmonic),
- a vector potential **A**, with **B** = ∇×**A** (divergence-free by construction).

Each coordinate system and each of the three ways keeps its own formulas. Formulas use
`+ - * / ^`, parentheses, the coordinates (`R, phi, Z` or `x, y, z`), `pi`, and the functions

```
sin cos tan asin acos atan atan2(y, x) sinh cosh tanh exp log sqrt abs sign
besselI(n, x)            modified Bessel function I_n
dommD(m, n, R, Z)        Dommaschk's D_{m,n}:  dommD(m, n, R, Z) * cos(m*phi)  solves Laplace's equation
dommN(m, n, R, Z)        Dommaschk's N_{m,n}   (R and Z in units of the major radius)
```

Any other name is a parameter and gets a slider. Enter (or the Apply button) applies an edited
formula; moving a parameter slider applies on release. Lengths are in metres and **B** in tesla.

**Flux surface.** The slider sets the flux label ψ = Ψ_T / 2π in weber, where Ψ_T is the toroidal
flux through the cross-section of the surface. It runs from the magnetic axis to the last closed
surface that was found. The surface is coloured by |**B**|; the colour range is fixed per field.
ι is the rotational transform of the surface shown.

Where there is no flux surface at the chosen ψ (an island chain, a chaotic region, or a field line
that closes on itself), the view shows a Poincaré cloud instead: points on one field line at random
toroidal angles.

**Display.** "Show magnetic field" draws 30 field lines on the surface as thin white dashes that
move along **B** at a speed proportional to |**B**|. The lengths of the dashes and of the gaps
between them are random (log-normal). "Cut-away" removes a wedge of the torus, centred on φ = 0, so
that the inside and the magnetic axis are visible.

Settings that are not in the panel (number of field lines, dash lengths, surface opacity, mesh
resolution, colours, tolerances, …) are constants in [`config.js`](config.js).

## How it works

1. **Field** (`src/math`, `src/field`). Formulas are parsed, differentiated symbolically where
   needed (∇Φ, ∇×A, ∇·B) and compiled to one JavaScript function.
2. **Field lines** (`src/compute/trace.js`). dR/dφ = R B_R/B_φ, dZ/dφ = R B_Z/B_φ, integrated with
   an adaptive Dormand–Prince method in double precision. B_φ must not change sign.
3. **Magnetic axis** (`axis.js`). Fixed point of the one-turn Poincaré map, by Newton's method.
4. **Scan** (`scan.js`). Field lines are started along a ray from the axis. A line lies on a flux
   surface if its crossings x_k of the plane φ = 0, sorted by frac(k ι), form a smooth closed curve
   around the axis: on a surface that sort order is the order along the cross-section, because
   frac(k ι) is the straight-field-line angle θ\*/2π of x_k. ψ follows by integrating B_φ over the
   cross-section (`flux.js`). This gives a table from ψ to start point, and the last closed surface.
5. **Surface** (`surface.js`). For the chosen ψ one field line is followed for 200 turns or more
   and recorded on 240 planes of constant φ. In the (θ\*, φ) grid the surface closes on itself
   exactly and field lines are straight lines θ\* = θ\*₀ + ι φ.
6. **Rendering** (`src/render`). WebGL2 with depth peeling for correct transparency, rendered at
   twice the resolution and averaged down.

Steps 1–5 run in a Web Worker (`src/compute/worker.js` around `engine.js`).

## Files

```
index.html, style.css      page and design
config.js                  constants that are set in source only
src/main.js                connects panel, worker and view
src/presets.js             the built-in example fields
src/ui/                    control panel, colour bar
src/math/                  formula parser, symbolic derivatives, compiler, special functions, matrices,
                           random numbers
src/field/                 from formulas to B(R, φ, Z)
src/compute/               everything that runs in the worker
src/render/                WebGL: camera, depth peeling, surface, dashes and their pattern, axis, cloud
tests/                     run with:  node --test tests/*.test.js
```

## Tests

```
node --test tests/*.test.js
```

They cover the formula language and its derivatives, the Dommaschk functions (Laplace's equation),
the example fields (divergence-free; vacuum fields curl-free; both coordinate systems agree), the
whole computation against the Solov'ev tokamak, for which the axis, ι on the axis and ψ are known
in closed form, and the random dash patterns.

## Accuracy and limits

- ψ is accurate to about 1 part in 10⁴, ι to about 1 part in 10⁶; mesh points lie on the true
  surface to a few parts in 10⁴ of the minor radius.
- A surface whose ι is very close to a rational number with a small denominator needs many turns
  before one field line covers it; the page follows a line for up to 3200 turns and otherwise shows
  the Poincaré cloud. Exactly rational surfaces (closed field lines) are always shown as a cloud.
- A field given by components is taken as it is. If it is not divergence-free, the panel says so
  when surfaces are found anyway; usually none are found.
- The scan looks outboard of the axis in the plane φ = 0. Where to look for the axis and how far
  out to scan can be set under "Advanced".
