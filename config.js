// Constants that are set here in the source only; none of them appear in the control panel.
// Lengths are in metres, fields in tesla, fluxes in weber.

// ---- Field lines -------------------------------------------------------------------------
export const N_FIELD_LINES = 30;        // lines per surface, evenly spaced by arc length at phi = 0
export const FIELD_LINE_TURNS = 1;      // toroidal turns each line is followed for
export const DASH_WIDTH_PX = 1.1;       // dash thickness in CSS pixels
// Dash and gap lengths are random: log-normal with these medians (as fractions of the major radius)
// and this spread, cut off at two sigma (see src/render/dashPattern.js).
export const DASH_LENGTH = 0.11;        // median dash length
export const DASH_GAP = 0.08;           // median gap length
export const DASH_SPREAD = 0.55;        // sigma of log(length): 0 = all equal; at 0.55, about 70 % of the lengths
                                        // are within a factor 1.7 of the median and all within a factor 3
export const DASH_SEED = 20261114;      // fixed seed: the same pattern on every visit
export const DASH_SPEED = 0.22;         // travel speed in major radii per second (at mean |B|)
export const DASH_FADE = 0.35;          // fade-in/out length at the line ends, in major radii
export const DASH_COLOR = [1.0, 1.0, 1.0];
export const DASH_EDGE = 0.45;          // strength of the thin dark rim that keeps dashes visible on bright colours

// ---- Flux surface ------------------------------------------------------------------------
export const SURFACE_OPACITY = 0.8;
export const MESH_THETA = 96;           // mesh points the short way around
export const MESH_PHI = 240;            // mesh points the long way around
export const MESH_THETA_FINE = 480;     // points per cross-section before they are spread evenly by arc length

// ---- Magnetic axis and cut-away ----------------------------------------------------------
export const AXIS_RADIUS = 0.007;       // tube radius as a fraction of the major radius
export const AXIS_COLOR = [0.13, 0.11, 0.16];
export const CUTAWAY_DEFAULT_DEG = 90;

// ---- Poincare cloud (shown where no flux surface exists) --------------------------------
export const CLOUD_POINTS = 24000;      // dots, at random toroidal angles along one field line
export const CLOUD_TURNS = 600;         // toroidal turns the field line is followed for
export const CLOUD_POINT_PX = 2.4;      // dot diameter in CSS pixels
export const CLOUD_SEED = 20261113;     // fixed seed: the same psi always gives the same cloud

// ---- Poincare section (the 2D view) -------------------------------------------------------
export const SECTION_LINES = 40;        // field lines when the page opens (slider: 10 to SECTION_LINES_MAX)
export const SECTION_LINES_MAX = 200;
export const SECTION_TURNS = 600;       // crossings of the plane per field line when the page opens
export const SECTION_TURNS_MAX = 3000;
export const SECTION_PSI_MIN = 0.01;    // no field lines start inside this fraction of psi_max (or of the psi of the
                                        // last closed surface, if psi_max is larger)
export const SECTION_PSI_LIMIT = 2;     // psi_max goes up to this multiple of the psi of the last closed surface
export const SECTION_SNAP = 0.02;       // psi_max snaps to the last closed surface within this part of the slider
export const SECTION_SEED = 20261115;   // fixed seed: the same field lines on every visit ("New points" draws others)
export const SECTION_RTOL = 1e-9;       // relative tolerance of the integrator for these lines
export const SECTION_DOT_PX = 1.5;      // dot size in CSS pixels
export const SECTION_COLOR_RANGE = [0, 0.85];   // the part of matplotlib's "viridis" that is used, from the axis
                                                // to the last closed surface; its yellow end is too faint on the background
export const SECTION_OUTSIDE_COLORS = ['4a3f37', 'a8998a'];   // warm greys for lines that start outside the last
                                                              // closed surface, from there to SECTION_PSI_LIMIT
export const SECTION_WORKERS = 4;       // at most this many workers follow the lines side by side

// ---- Field-line tracing ------------------------------------------------------------------
export const TRACE_RTOL = 5e-10;        // relative tolerance of the Dormand-Prince integrator for traces of up to
                                        // 200 turns; longer traces use a tighter one (see traceOrbit)
export const TRACE_HMAX = 0.2;          // largest step in toroidal angle (rad)
export const SURFACE_TURNS = 200;       // turns used to build a surface (doubled if it is not filled)
export const SURFACE_TURNS_MAX = 3200;
export const SCAN_POINTS = 40;          // start points between the axis and the edge
export const SCAN_TURNS = 160;          // turns per start point during the scan
export const SCAN_TURNS_MAX = 640;
export const LCFS_BISECTIONS = 5;       // refinement steps for the last closed surface
export const MAX_GAP = 1 / 48;          // largest allowed hole (fraction of the poloidal
                                        // circumference) left by a field line on its surface
export const MAX_ROUGHNESS = 0.05;      // above this the ordered crossings are not a smooth curve
                                        // (clean surfaces score below 0.03, chaotic lines near 1)
export const DEFAULT_SCAN_LIMIT = 0.8;  // scan this far out from the axis (fraction of R_axis)
                                        // unless the preset or the panel says otherwise

// ---- Rendering ---------------------------------------------------------------------------
export const BACKGROUND = [0.953, 0.929, 0.886];   // #f3ede2, light beige
export const PEEL_PASSES = 4;           // depth-peeling layers
export const MIN_RENDER_SCALE = 2;      // supersampling: render at least this many pixels per CSS pixel
export const FOV_DEG = 32;
export const CAMERA_AZIMUTH_DEG = -5;       // looks into the cut-away, which is centred on phi = 0
export const CAMERA_ELEVATION_DEG = 28;
export const MAX_ELEVATION_DEG = 89;    // vertical drag stops just short of the poles

// ---- Saving the view as a PNG -------------------------------------------------------------
export const EXPORT_SCALE = 3;          // image pixels per CSS pixel: the image looks like the screen, only sharper
export const EXPORT_MAX_PIXELS = 50e6;  // larger views are saved at a smaller scale
export const EXPORT_MARGIN_PX = 8;      // transparent margin around the picture, in CSS pixels
export const EXPORT_TILE_PX = 1024;     // the 3D view is rendered in tiles of this many image pixels square
