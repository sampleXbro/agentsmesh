import { describe, expect, it } from 'vitest';
import { parseJsoncObject } from '../../../../src/utils/text/jsonc-object.js';

describe('parseJsoncObject', () => {
  it.each([
    ['plain JSON', '{"a":1}', { a: 1 }],
    ['comments and a trailing comma', '{ // note\n "a": 1, /* x */ }', { a: 1 }],
    ['a blank file', ' \n', {}],
    ['a file with comments only', '// nothing yet\n/* really */\n', {}],
  ])('reads %s', (_name, text, expected) => {
    expect(parseJsoncObject(text)).toEqual(expected);
  });

  it.each([
    ['broken JSON', '{"a": '],
    ['a list', '[1]'],
    ['a string', '"a"'],
    ['null', 'null'],
    ['a word', 'hello'],
  ])('returns null for %s', (_name, text) => {
    expect(parseJsoncObject(text)).toBeNull();
  });
});
