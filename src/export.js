// Saving the view as a PNG image with a transparent background.
//
// The settings of the picture go into the file as text entries (iTXt chunks): they do not change
// the image, viewers ignore them, and tools such as `exiftool image.png` list them.
//
// Everything here except savePNG() and the canvas helpers runs without a page as well (see
// tests/export.test.js).

import { EXPORT_MARGIN_PX, EXPORT_MAX_PIXELS, EXPORT_SCALE } from '../config.js';
import { analyze, COORDS, MODES } from './field/field.js';

// ---- PNG text entries --------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 as used by PNG (and zlib). */
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** A PNG keyword: 1 to 79 printable Latin-1 characters, no leading, trailing or double spaces. */
function checkKeyword(keyword) {
  const ok = keyword.length <= 79 && /^[\x20-\x7e\xa1-\xff]+$/.test(keyword) && !/^ | $|  /.test(keyword);
  if (!ok) throw new Error(`Not a valid PNG keyword: "${keyword}"`);
}

/** An iTXt chunk (uncompressed UTF-8 text, no language tag), with its length and CRC. */
function textChunk(keyword, text) {
  checkKeyword(keyword);
  const key = Uint8Array.from(keyword, c => c.charCodeAt(0));
  const value = new TextEncoder().encode(text);
  // keyword, 0, compression flag 0, compression method 0, language tag "" + 0, translated keyword "" + 0, text
  const data = new Uint8Array(key.length + 5 + value.length);
  data.set(key, 0);
  data.set(value, key.length + 5);
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set([105, 84, 88, 116], 4);                  // "iTXt"
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  return chunk;
}

/**
 * The PNG file `png` (bytes) with text entries added right after its header chunk.
 * @param entries [[keyword, text], ...]
 */
export function withText(png, entries) {
  if (!SIGNATURE.every((b, i) => png[i] === b)) throw new Error('Not a PNG file');
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  if (String.fromCharCode(...png.subarray(12, 16)) !== 'IHDR') throw new Error('PNG file without a header chunk');
  const afterHeader = 8 + 12 + view.getUint32(8);
  const chunks = entries.map(([keyword, text]) => textChunk(keyword, text));
  const out = new Uint8Array(png.length + chunks.reduce((n, c) => n + c.length, 0));
  out.set(png.subarray(0, afterHeader), 0);
  let o = afterHeader;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  out.set(png.subarray(afterHeader), o);
  return out;
}

// ---- cropping ----------------------------------------------------------------------------

/** The smallest rectangle { x, y, width, height } that holds every pixel with alpha > 0 (RGBA bytes), or null. */
export function opaqueBounds(data, width, height) {
  let x0 = width, x1 = -1, y0 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = 4 * width * y;
    let first = -1, last = -1;
    for (let x = 0; x < width; x++) {
      if (data[row + 4 * x + 3]) { first = x; break; }
    }
    if (first < 0) continue;
    for (let x = width - 1; x >= first; x--) {
      if (data[row + 4 * x + 3]) { last = x; break; }
    }
    if (y0 < 0) y0 = y;
    y1 = y;
    x0 = Math.min(x0, first);
    x1 = Math.max(x1, last);
  }
  return y0 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** `rect` grown by `margin` pixels on every side, but not beyond the image. */
export function grow(rect, margin, width, height) {
  const x = Math.max(0, rect.x - margin), y = Math.max(0, rect.y - margin);
  return {
    x, y,
    width: Math.min(width, rect.x + rect.width + margin) - x,
    height: Math.min(height, rect.y + rect.height + margin) - y,
  };
}

/** Image pixels per CSS pixel for a view of cssWidth x cssHeight. */
export function exportScale(cssWidth, cssHeight) {
  return Math.min(EXPORT_SCALE, Math.sqrt(EXPORT_MAX_PIXELS / Math.max(1, cssWidth * cssHeight)));
}

/** The transparent margin around a picture, in image pixels. */
export const exportMargin = scale => Math.round(EXPORT_MARGIN_PX * scale);

/**
 * A canvas with the part `rect` of an image whose RGBA bytes have premultiplied alpha (as WebGL
 * renders them), top row first.
 */
export function canvasFromPremultiplied(data, width, rect) {
  const out = new Uint8ClampedArray(4 * rect.width * rect.height);
  for (let y = 0; y < rect.height; y++) {
    let i = 4 * ((rect.y + y) * width + rect.x), o = 4 * rect.width * y;
    for (let x = 0; x < rect.width; x++, i += 4, o += 4) {
      const a = data[i + 3];
      if (!a) continue;
      const k = 255 / a;
      out[o] = data[i] * k; out[o + 1] = data[i + 1] * k; out[o + 2] = data[i + 2] * k; out[o + 3] = a;
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = rect.width; canvas.height = rect.height;
  canvas.getContext('2d').putImageData(new ImageData(out, rect.width, rect.height), 0, 0);
  return canvas;
}

/** The part `rect` of a canvas, as a canvas of its own. */
export function cropCanvas(source, rect) {
  const canvas = document.createElement('canvas');
  canvas.width = rect.width; canvas.height = rect.height;
  canvas.getContext('2d').drawImage(source, -rect.x, -rect.y);
  return canvas;
}

/** The canvas as a PNG file (Blob) with text entries. */
export async function pngBlob(canvas, entries) {
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('the browser could not encode the image'))), 'image/png');
  });
  const png = withText(new Uint8Array(await blob.arrayBuffer()), entries);
  return new Blob([png], { type: 'image/png' });
}

// ---- saving ------------------------------------------------------------------------------

/**
 * Ask where to save (Chrome's save dialog, if the browser has one), then make the file with
 * `render()` -> Promise<Blob> and write it. Without the dialog the file is downloaded under `name`.
 * The dialog comes first because the browser opens it only right after the click.
 * @returns the Blob, or null if the user cancelled
 */
export async function savePNG(name, render, onStart = () => {}) {
  let handle = null;
  if (window.showSaveFilePicker) {
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: name,
        id: 'stellarator-export',                       // the dialog opens in the folder used last time
        types: [{ description: 'PNG image', accept: { 'image/png': ['.png'] } }],
      });
    } catch (e) {
      if (e.name === 'AbortError') return null;        // cancelled
      handle = null;                                   // not allowed here: download instead
    }
  }
  onStart();
  const blob = await render();
  if (handle) {
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
  } else {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return blob;
}

// ---- what the picture shows: the text entries --------------------------------------------

/** A number with `digits` significant digits, without trailing zeros (and as the formulas write it). */
export function sig(value, digits = 6) {
  return Number.isFinite(value) ? String(Number(value.toPrecision(digits))) : String(value);
}

/** A position in metres; the axis of a symmetric field is found at Z = 0 to within rounding. */
const metres = value => sig(Math.abs(value) < 1e-9 ? 0 : value);

const MODE_TEXT = {
  B: 'components of B',
  phi: 'scalar potential Φ, B = ∇Φ',
  A: 'vector potential A, B = ∇ × A',
};

/**
 * The field: everything that was typed or chosen to define it, and the magnetic axis and last
 * closed surface that were found.
 * @param field { spec (as Panel._spec() makes it), name (example, or null for an edited field), info (from Engine.setField()) }
 */
export function fieldEntries({ spec, name, info }) {
  const { vars, labels } = COORDS[spec.coords];
  const entries = [];
  if (name) entries.push(['Example', name]);
  entries.push(['Coordinates', `(${labels.join(', ')})`]);
  entries.push(['Field given as', MODE_TEXT[spec.mode]]);
  for (let i = 0; i < MODES[spec.mode]; i++) {
    // "Formula Phi", not "Phi": tools that list the entries ignore case, and "phi" could be the plane
    const keyword = `Formula ${spec.mode === 'phi' ? 'Phi' : `${spec.mode}_${vars[i]}`}`;
    entries.push([keyword, spec.formulas[i].trim()]);
  }
  if (spec.definitions.trim()) entries.push(['Definitions', spec.definitions.trim()]);

  // the parameters that the formulas and the settings under "Advanced" use
  const used = analyze(spec).params.filter(p => p in spec.params);
  for (const text of [...spec.axisGuess, spec.limit]) {
    for (const word of String(text).match(/[A-Za-z_][A-Za-z_0-9]*/g) || []) {
      if (word in spec.params && !used.includes(word)) used.push(word);
    }
  }
  if (used.length) entries.push(['Parameters', used.map(p => `${p} = ${spec.params[p]}`).join(', ')]);
  entries.push(['Axis guess', `R = ${spec.axisGuess[0]}, Z = ${spec.axisGuess[1]}`]);
  entries.push(['Scan limit', spec.limit || 'auto']);
  if (info) {
    entries.push(['Magnetic axis', `R = ${metres(info.axis.R)} m, Z = ${metres(info.axis.Z)} m at φ = 0`]);
    entries.push(['Last closed surface', `ψ = ${sig(info.psiMax)} Wb`]);
  }
  return entries;
}

/** The program and the time; they come last. */
export function stampEntries() {
  return [['Software', 'Stellarator field explorer'], ['Creation Time', new Date().toISOString()]];
}

const degrees = radians => {
  let d = radians * 180 / Math.PI;
  d -= 360 * Math.round(d / 360);                    // -180..180
  return sig(d, 4);
};

/**
 * The 3D view.
 * @param result  the surface or cloud that is shown (Engine.surfaceAt())
 * @param psiMax  psi of the last closed surface
 * @param display Scene.describe()
 */
export function surfaceEntries(result, psiMax, display) {
  const title = result.kind === 'cloud' ? 'Poincaré cloud' : result.closedLines ? 'Surface of constant pressure' : 'Flux surface';
  const entries = [['Title', title]];
  entries.push(['psi', `${sig(result.psi)} Wb (${sig(result.psi / psiMax, 4)} of the last closed surface)`]);
  if (Number.isFinite(result.iota)) entries.push(['iota', (result.kind === 'cloud' ? '≈ ' : '') + sig(result.iota)]);
  if (result.kind === 'surface') entries.push(['Magnetic field lines', display.showField ? 'shown' : 'hidden']);
  entries.push(['Cut-away', display.cut > 0 ? `${sig(display.cut * 180 / Math.PI, 4)}° wide, centred on φ = 0` : 'off']);
  entries.push(['Camera', `azimuth ${degrees(display.azimuth)}°, elevation ${degrees(display.elevation)}°, ` +
    `distance ${sig(display.distance, 4)} m from the origin`]);
  return entries;
}

/**
 * The Poincare section.
 * @param picture SectionView.describe()
 */
export function sectionEntries(picture) {
  const { phi, lines, turns, dots, seed, range, mark, axes, psiMax, escaped, field } = picture;
  const entries = [['Title', `Poincaré section at φ = ${phi}°`]];
  entries.push(['Plane', `φ = ${phi}°`]);
  const top = field?.info?.psiMax;
  entries.push(['psi_max', (top ? `${sig(psiMax * top)} Wb, ` : '') +
    (psiMax === 1 ? 'the last closed surface' : `${sig(psiMax, 4)} times the psi of the last closed surface`)]);
  entries.push(['Field lines', escaped ? `${lines}, of which ${escaped} escaped` : String(lines)]);
  entries.push(['Turns per field line', String(turns)]);
  entries.push(['Dots', String(dots)]);
  entries.push(['Random seed', String(seed)]);
  entries.push(['Plot range', `R from ${sig(range.rMin, 5)} to ${sig(range.rMax, 5)} m, ` +
    `Z from ${sig(range.zMin, 5)} to ${sig(range.zMax, 5)} m`]);
  entries.push(['Coordinate axes', axes ? 'shown' : 'hidden']);
  if (mark) entries.push(['Magnetic axis in this plane', `R = ${metres(mark[0])} m, Z = ${metres(mark[1])} m`]);
  return entries;
}
