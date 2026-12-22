import { describe, expect, it } from 'vitest';
import { toCommaSeparatedGlobs } from '../../../../src/targets/import/shared-import-helpers.js';

describe('native comma-separated glob lists', () => {
  it('respects balanced nested brace alternatives and character classes', () => {
    expect(
      toCommaSeparatedGlobs('  src/{api,{lib,tools}}/*.{ts,tsx}, test/[a,b{}]/*.ts, docs/*.md, '),
    ).toEqual(['src/{api,{lib,tools}}/*.{ts,tsx}', 'test/[a,b{}]/*.ts', 'docs/*.md']);
  });

  it('keeps escaped commas in a pattern and still splits separator commas', () => {
    expect(
      toCommaSeparatedGlobs(String.raw`docs/report\,draft.md, src/\[notes\].ts, **/*.json`),
    ).toEqual([String.raw`docs/report\,draft.md`, String.raw`src/\[notes\].ts`, '**/*.json']);
  });

  it('uses native arrays without splitting each entry, and omits invalid field types', () => {
    expect(toCommaSeparatedGlobs(['docs/{en,de}/*.md', false, '*.json'])).toEqual([
      'docs/{en,de}/*.md',
      '*.json',
    ]);
    expect(toCommaSeparatedGlobs(4)).toEqual([]);
  });
});
