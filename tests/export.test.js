// Saving the view: text entries in a PNG file, cropping, and the description of the field.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, inflateSync } from 'node:zlib';
import { crc32, fieldEntries, grow, opaqueBounds, withText } from '../src/export.js';
import { PRESETS, presetSpec } from '../src/presets.js';

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** A 2 x 1 RGBA image: one red pixel, one transparent. */
function tinyPNG() {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0); header.writeUInt32BE(1, 4);
  header[8] = 8; header[9] = 6;                          // 8 bits, RGBA
  const raw = Buffer.from([0, 255, 0, 0, 255, 0, 0, 0, 0]);
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]));
}

/** The chunks of a PNG file: [{ type, data, crcOk }] */
function chunks(png) {
  const buf = Buffer.from(png);
  const list = [];
  for (let o = 8; o < buf.length;) {
    const length = buf.readUInt32BE(o);
    const type = buf.toString('latin1', o + 4, o + 8);
    const data = buf.subarray(o + 8, o + 8 + length);
    list.push({ type, data, crcOk: crc32(buf.subarray(o + 4, o + 8 + length)) === buf.readUInt32BE(o + 8 + length) });
    o += 12 + length;
  }
  return list;
}

test('crc32 is the CRC of PNG and zlib', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
});

test('text entries go into iTXt chunks right after the header; the image stays the same', () => {
  const png = tinyPNG();
  const entries = [['Title', 'Poincaré section at φ = 30°'], ['Definitions', 's = x^2\nF = sqrt(1 - s)'], ['Empty', '']];
  const out = withText(png, entries);
  const list = chunks(out);
  assert.deepEqual(list.map(c => c.type), ['IHDR', 'iTXt', 'iTXt', 'iTXt', 'IDAT', 'IEND']);
  assert.ok(list.every(c => c.crcOk));
  list.slice(1, 4).forEach(({ data }, i) => {
    const [keyword, text] = entries[i];
    const end = data.indexOf(0);
    assert.equal(data.toString('latin1', 0, end), keyword);
    // compression flag and method 0, empty language tag and translated keyword
    assert.deepEqual([...data.subarray(end, end + 5)], [0, 0, 0, 0, 0]);
    assert.equal(data.subarray(end + 5).toString('utf8'), text);
  });
  const before = chunks(png), after = list;
  assert.deepEqual(after.find(c => c.type === 'IDAT').data, before.find(c => c.type === 'IDAT').data);
  assert.deepEqual([...inflateSync(after.find(c => c.type === 'IDAT').data)], [0, 255, 0, 0, 255, 0, 0, 0, 0]);
});

test('invalid keywords and files are refused', () => {
  const png = tinyPNG();
  for (const keyword of ['', ' Title', 'Title ', 'Two  spaces', 'ψ', 'x'.repeat(80)]) {
    assert.throws(() => withText(png, [[keyword, 'text']]), /keyword/);
  }
  assert.throws(() => withText(new Uint8Array(20), [['Title', 'x']]), /Not a PNG/);
});

test('opaqueBounds finds the pixels that are not transparent', () => {
  const width = 6, height = 5;
  const data = new Uint8Array(4 * width * height);
  assert.equal(opaqueBounds(data, width, height), null);
  data[4 * (1 * width + 4) + 3] = 1;          // (4, 1), barely visible
  data[4 * (3 * width + 2) + 3] = 255;        // (2, 3)
  assert.deepEqual(opaqueBounds(data, width, height), { x: 2, y: 1, width: 3, height: 3 });
  assert.deepEqual(grow({ x: 2, y: 1, width: 3, height: 3 }, 2, width, height), { x: 0, y: 0, width: 6, height: 5 });
  assert.deepEqual(grow({ x: 2, y: 2, width: 1, height: 1 }, 1, width, height), { x: 1, y: 1, width: 3, height: 3 });
});

test('the field is described by its formulas and only the parameters it uses', () => {
  const preset = PRESETS.find(p => p.id === 'tokamak');
  const spec = presetSpec(preset, 'cyl');
  spec.params.unused = 7;                      // left over from another example
  spec.params.reach = 0.3;
  spec.limit = 'reach*R0';                     // a parameter used only under "Advanced"
  const entries = Object.fromEntries(fieldEntries({ spec, name: preset.name, info: null }));
  assert.equal(entries.Example, preset.name);
  assert.equal(entries.Coordinates, '(R, φ, Z)');
  assert.deepEqual([entries['Formula B_R'], entries['Formula B_phi'], entries['Formula B_Z']], preset.formulas.cyl);
  assert.equal(entries['Scan limit'], 'reach*R0');
  const listed = entries.Parameters.split(', ').map(p => p.split(' = ')[0]);
  assert.ok(!listed.includes('unused'));
  assert.ok(listed.includes('reach'));
  for (const name of Object.keys(preset.params)) assert.ok(listed.includes(name), name);

  const edited = Object.fromEntries(fieldEntries({ spec: presetSpec(PRESETS[0], 'cart'), name: null, info: null }));
  assert.equal(edited.Example, undefined);
  assert.equal(edited.Coordinates, '(x, y, z)');
  assert.ok('Formula Phi' in edited || 'Formula B_x' in edited || 'Formula A_x' in edited);
  // tools that list the entries ignore case: no two keywords may differ in case only
  const keywords = fieldEntries({ spec: presetSpec(PRESETS[0], 'cyl'), name: 'x', info: { axis: { R: 1, Z: 0 }, psiMax: 1 } })
    .map(e => e[0].toLowerCase());
  assert.equal(new Set(keywords).size, keywords.length);
});
