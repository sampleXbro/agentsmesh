import { describe, expect, it } from 'vitest';
import { toWholeSeconds } from '../../../src/core/hook-command.js';

describe('toWholeSeconds', () => {
  it.each([
    [30, 30],
    [0.2, 1],
    [1.5, 2],
  ])('turns %s into %s', (timeout, expected) => {
    expect(toWholeSeconds(timeout)).toBe(expected);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, '30', null, undefined])(
    'gives no timeout for %s',
    (timeout) => {
      expect(toWholeSeconds(timeout)).toBeUndefined();
    },
  );
});
