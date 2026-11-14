// The random dash patterns of the field lines.  Run with:  node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { dashPattern, PATTERN_LENGTH, CUTOFF } from '../src/render/dashPattern.js';

const OPTIONS = { rows: 30, dash: 0.11, gap: 0.08, sigma: 0.55, seed: 7 };
const pattern = dashPattern(OPTIONS);

/** Dash and gap lengths of a row, in major radii; the row is a circle. */
function lengths(list) {
  const dashes = list.map(([start, end]) => (end - start) * PATTERN_LENGTH);
  const gaps = list.map(([, end], k) => ((k < list.length - 1 ? list[k + 1][0] : list[0][0] + 1) - end) * PATTERN_LENGTH);
  return { dashes, gaps };
}

test('rows are full circles of alternating dashes and gaps', () => {
  assert.equal(pattern.dashes.length, OPTIONS.rows);
  for (const list of pattern.dashes) {
    const { dashes, gaps } = lengths(list);
    const sum = [...dashes, ...gaps].reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - PATTERN_LENGTH) < 1e-9, `row length ${sum}`);
    assert.ok(list[0][0] >= 0 && list.at(-1)[0] < 1);
    assert.ok(gaps.every(g => g > 0) && dashes.every(d => d > 0));
  }
});

test('lengths are log-normal about the medians, within the cut-off', () => {
  const all = pattern.dashes.map(lengths);
  const dashes = all.flatMap(l => l.dashes), gaps = all.flatMap(l => l.gaps);
  const median = v => v.slice().sort((a, b) => a - b)[v.length >> 1];
  const logSpread = (v, m) => Math.sqrt(v.reduce((a, x) => a + Math.log(x / m) ** 2, 0) / v.length);
  // rows are squeezed to their exact length: allow for that factor (the last dash and gap of a row)
  const slack = 1 + (OPTIONS.dash + OPTIONS.gap) * Math.exp(CUTOFF * OPTIONS.sigma) / PATTERN_LENGTH;
  const range = Math.exp(CUTOFF * OPTIONS.sigma);
  for (const [values, m] of [[dashes, OPTIONS.dash], [gaps, OPTIONS.gap]]) {
    assert.ok(values.length > 1000);
    assert.ok(Math.abs(median(values) / m - 1) < 0.1, `median ${median(values)} for ${m}`);
    assert.ok(Math.min(...values) >= m / range / slack && Math.max(...values) <= m * range);
    // a normal distribution cut off at 2 sigma has 0.88 of its standard deviation
    assert.ok(Math.abs(logSpread(values, m) / (0.88 * OPTIONS.sigma) - 1) < 0.1, `spread ${logSpread(values, m)}`);
  }
});

test('rows differ and do not start in step', () => {
  const starts = pattern.dashes.map(list => list[0][0].toFixed(6));
  assert.equal(new Set(starts).size, OPTIONS.rows);
});

test('the same seed gives the same pattern', () => {
  assert.deepEqual(dashPattern(OPTIONS).data, pattern.data);
  assert.notDeepEqual(dashPattern({ ...OPTIONS, seed: 8 }).data, pattern.data);
});

test('the lookup table finds the dash at every point', () => {
  const { width, data, dashes } = pattern;
  // what the shader does: a point is drawn if it lies in the dash stored in its texel
  const drawn = (r, x) => {
    const o = 2 * (r * width + Math.min(Math.floor(x * width), width - 1));
    return x >= data[o] && x <= data[o + 1];
  };
  const inDash = (r, x) => dashes[r].some(([start, end]) => (x >= start && x <= end) || (x + 1 >= start && x + 1 <= end));
  const eps = 1e-6;                     // the table holds single-precision numbers
  for (let r = 0; r < dashes.length; r++) {
    // just inside and just outside both ends of every dash, and its middle
    for (const [start, end] of dashes[r]) {
      for (const [x, expected] of [[start + eps, true], [end - eps, true], [0.5 * (start + end), true], [start - eps, false], [end + eps, false]]) {
        const wrapped = x - Math.floor(x);
        assert.equal(drawn(r, wrapped), expected, `row ${r}, x = ${x}`);
      }
    }
    // and a regular sweep that is not aligned with the texels
    for (let i = 0; i < 20000; i++) {
      const x = (i + 0.37) / 20000;
      if (dashes[r].some(([start, end]) => [start, end, start - 1, end - 1].some(edge => Math.abs(x - edge) < eps))) continue;
      assert.equal(drawn(r, x), inDash(r, x), `row ${r}, x = ${x}`);
    }
  }
});
