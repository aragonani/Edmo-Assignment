import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDollars } from '../src/planner/brief.js';

test('USD amounts convert to exact integer cents, including zero and pasted prices', () => {
  for (const [value, cents] of [['0', 0], ['.05', 5], ['0.29', 29], ['3.5', 350],
    ['$1,234.56', 123456], [' 4000.00 ', 400000], ['00090', 9000]]) {
    assert.equal(parseDollars(value), cents);
  }
});

test('USD entry rejects negatives, misplaced separators, fractions of a cent and unsafe totals', () => {
  for (const input of ['', '.', '4,00', '1,000,00', '-1', '1e3', '$', '12.345', 'NaN', '999999999999999999.00']) {
    assert.equal(parseDollars(input), null, input);
  }
});
