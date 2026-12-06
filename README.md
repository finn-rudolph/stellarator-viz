# Stellarator field explorer

Interactive view of a toroidal magnetic field: its flux surfaces and field lines in 3D, and a
Poincaré section in 2D. Plain JavaScript modules and WebGL2: no libraries, no build step.

## Run

```
python3 serve.py
```

then open <http://localhost:8080> in Chrome. (The page has to come from a server: browsers do not
load JavaScript modules or workers from `file://`.) The fonts are loaded from Google Fonts; without
a connection the page falls back to the system sans-serif.

`serve.py` is Python's built-in server plus one header that makes the browser check for changed
files on every load. `python3 -m http.server` works too, but then the browser keeps running old
copies of scripts for hours after they have changed. A hard reload does not refresh the scripts of
the web workers, so the page can end up waiting for an outdated worker; emptying the browser cache
is the only way out then.

Optional URL parameters: `?preset=l2|l3|dommaschk|tokamak|islands|closed|sheared|perturbed`, `&coords=cyl|cart`,
`&psi=0..1` (fraction of the largest ψ), `&cut=<degrees>`, `&field=0`; for the Poincaré section
`&view=2d`, `&phi=<degrees>`, `&psimax=0..2` (multiple of the ψ of the last closed surface),
`&lines=<number>`, `&turns=<number>`, `&seed=<number>` (the random seed of the start points, as stored
in a saved image), `&axes=0`.

## Using it

The switch at the top of the view chooses between the 3D view and the 2D Poincaré section. The
panel shows the field in both, and below it the controls of the view that is shown.

| | 3D view | 2D Poincaré section |
|---|---|---|
| Drag | left/right: rotate about the Z axis; up/down: tilt (stops at the poles) | move |
| Wheel, two-finger scroll, pinch | zoom | zoom about the pointer |
| Double-click | reset the view | reset the view |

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

Any other name is a parameter and gets a slider, unless it is defined in the box "with" below the
formulas: one `name = formula` per line, in any order, for quantities the formulas share (for
example `s = x^2/a^2 + y^2/b^2`). Enter (or the Apply button) applies an edited formula, Ctrl+Enter
in the definitions; moving a parameter slider applies on release. Lengths are in metres and **B**
in tesla.

The two examples "Analytic 3D equilibrium" are the exact three-dimensional equilibria of M.
Landreman, "Analytic toroidal 3D MHD equilibria and steady Euler flows with invariant surfaces"
(2026), in the paper's normalisation. The last example is a perturbed version of the one with shear.

**Flux surface.** The slider sets the flux label ψ = Ψ_T / 2π in weber, where Ψ_T is the toroidal
flux through the cross-section of the surface. It runs from the magnetic axis to the last closed
surface that was found. The surface is coloured by |**B**|; the colour range is fixed per field.
ι is the rotational transform of the surface shown: turns of a field line around the magnetic axis
per turn around the torus, counted counter-clockwise in the (R, Z) plane as φ increases. Papers
that count the poloidal angle the other way round quote the opposite sign.

If the field lines of a surface close on themselves after a single turn, one line does not cover
the surface. Where the field has a pressure gradient, ∇p = (∇×**B**)×**B**, the page then shows the
surface of constant pressure through that line instead (`src/compute/pressure.js`).

Where there is no flux surface at the chosen ψ (an island chain, a chaotic region, or a field line
that closes on itself), the view shows a Poincaré cloud instead: points on one field line at random
toroidal angles.

**Display.** "Show magnetic field" draws 30 field lines on the surface as thin white dashes that
move along **B** at a speed proportional to |**B**|. The lengths of the dashes and of the gaps
between them are random (log-normal). "Cut-away" removes a wedge of the torus, centred on φ = 0, so
that the inside and the magnetic axis are visible.

**Poincaré section.** The 2D view follows a number of field lines for many turns and puts a dot
wherever one crosses the plane φ = const, in the (R, Z) plane with equal scales. Flux surfaces show
up as closed curves, island chains as chains of small closed curves, chaotic regions as scattered
dots. A cross marks the magnetic axis.

- The field lines start at random points with ψ up to ψ_max, uniform in toroidal flux. That is ψ
  uniform at random with a random place on the surface, and it hits islands in proportion to their
  size. Each line has one colour, by the ψ it starts at, so that neighbouring lines can be told
  apart: inside the last closed surface from the magnetic axis (dark) outwards (light), outside it
  in warm greys, again from dark to light.
- ψ_max runs from the magnetic axis to twice the ψ of the last closed surface. By default it is at
  the last closed surface, which is marked on the slider, and it snaps back there when dragged close
  (the arrow keys step past it). Beyond it the view shows what lies outside: island chains, the
  chaotic edge, and field lines that leave. Outside the last closed surface there are no flux
  surfaces to label, so there ψ is the flux through the cross-section of the last closed surface at
  φ = 0, scaled up about the magnetic axis until it passes through the point. If the scaled
  cross-section would leave the region where field lines can be followed (or come close to R = 0),
  ψ_max stops short of twice. "Field lines" is the total, inside and outside, and the home view grows
  with the region the lines start from.
- A field line that leaves the region where it can be followed (a box several times the scan limit
  around the axis) gets no more dots; the status next to "New points" counts these escaped lines.
- φ sets the plane. The lines stay the same ones, with the same colours; moving the slider follows
  them again, and the picture builds up within a second or two.
- "Field lines" and "Turns per field line" set how many lines and how many dots per line. More of
  either continues the picture, fewer hides part of it.
- "New points" draws other field lines. Without it the lines are the same on every visit.
- "Show coordinate axes" switches the frame, the ticks, the numbers and the axis titles on and off.
  The dots stay where they are, inside the frame that is no longer drawn.

**Saving the view.** "Save PNG", at the bottom of the panel, saves the view that is shown as a PNG
image with a transparent background, three times the size on screen. Dots, lines and text grow with
it, so the image looks like the screen, only sharper.

- The 3D view is cropped to the surface (or cloud) and the magnetic axis, with a small margin, and
  shows the dashes where they were at the click. It can be saved once the view shows the field in
  the panel: from Apply until the new surface arrives it is not. The surface is 80 % opaque, so on a
  white page it looks lighter than on the beige background.
- The 2D view is cropped to the frame with its numbers and titles, or without the axes to the inside
  of the frame. It is saved with the dots that are there at the click, even while more are on their
  way.

Chrome asks where to save and suggests `magnetic-field.png` or `poincare-plot.png`; other browsers
download the file under that name. The settings of the picture are stored in the file as text
entries, which do not change the image: the field (example, coordinates, formulas, definitions,
parameters, the settings under "Advanced", the magnetic axis and the last closed surface), and for
the 3D view ψ, ι, the field lines, the cut-away and the camera, for the 2D view φ, ψ_max, field
lines (and how many escaped), turns, dots, random seed, the range of R and Z shown and the axes. `exiftool poincare-plot.png` lists
them. Programs that write a new file (image editors, PDF) usually leave them out.

Settings that are not in the panel (number of field lines in 3D, dash lengths, surface opacity, mesh
resolution, colours, tolerances, size of saved images, …) are constants in [`config.js`](config.js).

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

7. **Poincaré section** (`src/compute/section.js`, `src/sectionView.js`). ψ is known everywhere in
   the plane φ = 0: inside the last closed surface it is interpolated between the cross-sections of
   the surfaces the scan found (along each ray from the axis, √ψ linear in the distance), outside it
   comes from a table of the flux through the scaled cross-section. Start points are drawn where
   ψ ≤ ψ_max by rejection, with a probability proportional to B_φ, which makes them uniform in
   toroidal flux. They are always drawn from the box of the largest region, so that the same seed
   tries the same points whatever ψ_max is. The flow of the field conserves that flux, so the lines
   are spread the same way in every other plane. Each line is followed from φ = 0 to the plane and
   then once around per dot.

8. **Saving** (`src/export.js`). The 3D view is rendered again, without the background, in tiles of
   1024 × 1024 image pixels, each at twice that resolution and averaged down, so the size of the image
   is not limited by the GPU. The 2D view is drawn again on a canvas of the size of the image. The
   browser encodes the PNG, and the text entries are added as iTXt chunks after its header.

Steps 1–5 run in a Web Worker (`src/compute/worker.js` around `engine.js`). The field lines of the
Poincaré section are followed by up to four more workers (`sectionWorker.js`), a few turns of
every line at a time, so the 3D view never waits for them and the picture fills in evenly.

## Files

```
index.html, style.css      page and design
serve.py                   development server
config.js                  constants that are set in source only
src/main.js                connects panel, worker and the two views
src/sectionView.js         the 2D view: start points, workers, stored dots
src/presets.js             the built-in example fields
src/export.js              saving the view as a PNG: cropping, text entries, save dialog
src/ui/                    control panel, colour bar
src/math/                  formula parser, symbolic derivatives, compiler, special functions, matrices,
                           random numbers
src/field/                 from formulas to B(R, φ, Z)
src/compute/               everything that runs in the workers
src/render/                WebGL: camera, depth peeling, surface, dashes and their pattern, axis, cloud;
                           the 2D plot; colour maps
tests/                     run with:  node --test tests/*.test.js
```

## Tests

```
node --test tests/*.test.js
```

They cover the formula language and its derivatives, the Dommaschk functions (Laplace's equation),
the example fields (divergence-free; vacuum fields curl-free; both coordinate systems agree), the
whole computation against the Solov'ev tokamak, for which the axis, ι on the axis and ψ are known
in closed form, the Poincaré section (start points uniform in ψ, also beyond the last closed
surface, where ψ is checked against the exact flux through the scaled cross-section; a larger ψ_max
keeps the start points of a smaller one; every dot of a line on its flux surface), the random dash patterns, and the text entries of saved images.

## Accuracy and limits

- ψ is accurate to about 1 part in 10⁴, ι to about 1 part in 10⁶; mesh points lie on the true
  surface to a few parts in 10⁴ of the minor radius. The ψ of the start points of the Poincaré
  section (and so ψ_max and the colours of the lines) is interpolated between surfaces, to a few
  parts in 10³ of the ψ of the last closed surface.
- A surface whose ι is very close to a rational number with a small denominator needs many turns
  before one field line covers it; the page follows a line for up to 3200 turns and otherwise shows
  the Poincaré cloud. Exactly rational surfaces (closed field lines) are shown as a cloud, except
  those whose lines close after one turn in a field with a pressure gradient (see above).
- A field given by components is taken as it is. If it is not divergence-free, the panel says so
  when surfaces are found anyway; usually none are found.
- The scan looks outboard of the axis in the plane φ = 0. Where to look for the axis and how far
  out to scan can be set under "Advanced".
