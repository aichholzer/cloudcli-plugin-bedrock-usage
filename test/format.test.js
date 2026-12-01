import assert from 'node:assert/strict';
import test from 'node:test';

import { compact, niceStep } from '../src/index.js';

test('token counts at three significant digits', () => {
  const cases = [
    [0, '0'],
    [999, '999'],
    [1000, '1K'],
    [52_300, '52.3K'],
    [100_000, '100K'],
    [185_500_000, '186M'],
    [999_499, '999K'],
    [999_500, '1M'],
    [5_365_440_000, '5.37B'],
    [28_940_000, '28.9M'],
    [10_000_000, '10M']
  ];
  for (const [value, text] of cases) {
    assert.equal(compact(value), text, String(value));
  }
});

test('axis steps are the nearest of 1, 2, 5, and their powers of ten', () => {
  const cases = [
    [0.25, 0.2],
    [1, 1],
    [1.2, 1],
    [3, 2],
    [7, 5],
    [8, 10],
    [53.9, 50],
    [120, 100],
    [235, 200],
    [450, 500]
  ];
  for (const [raw, step] of cases) {
    assert.equal(niceStep(raw), step, String(raw));
  }
});
