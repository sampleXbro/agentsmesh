import { describe, expect, it } from 'vitest';
import { draftJsonc } from '../../../../src/utils/text/jsonc-draft.js';

const BASE = `{
  // first
  "a": 1,
  // about b
  "b": { "x": 1 }, // after b
  // about c
  "c": 3
}
`;

describe('draftJsonc', () => {
  it('removes one entry and keeps the comments around it', () => {
    const draft = draftJsonc(BASE);
    draft.set(['b'], undefined, { x: 1 });
    expect(draft.text()).toBe(`{
  // first
  "a": 1,
  // about b
  // after b
  // about c
  "c": 3
}
`);
  });

  it('removes the last entry together with the comma before it', () => {
    const draft = draftJsonc('{ "a": 1, "b": 2 }');
    draft.set(['b'], undefined, 2);
    expect(JSON.parse(draft.text())).toEqual({ a: 1 });
  });

  it('removes an entry on one line', () => {
    const draft = draftJsonc('{ "a": 1, /* mine */ "b": 2 }');
    draft.set(['a'], undefined, 1);
    expect(draft.text()).toBe('{ /* mine */ "b": 2 }');
  });

  it('puts a new entry at a position', () => {
    const draft = draftJsonc('{\n  "p": {\n    "b": 2\n  }\n}\n');
    draft.set(['p', 'a'], 1, undefined, 0);
    expect(draft.text()).toBe('{\n  "p": {\n    "a": 1,\n    "b": 2\n  }\n}\n');
  });

  it('writes a new key order, and nothing when the value is the same', () => {
    const draft = draftJsonc('{"a":{"x":1,"y":2}}');
    draft.set(['a'], { x: 1, y: 2 }, { x: 1, y: 2 });
    expect(draft.text()).toBe('{"a":{"x":1,"y":2}}');
    draft.set(['a'], { y: 2, x: 1 }, { x: 1, y: 2 });
    expect(Object.keys((JSON.parse(draft.text()) as { a: object }).a)).toEqual(['y', 'x']);
  });

  it('fills a blank file and one with comments only', () => {
    for (const base of ['', '// mine\n']) {
      const draft = draftJsonc(base);
      draft.set(['mcp'], { a: 1 }, undefined);
      expect(draft.text()).toContain('"mcp"');
      expect(draft.text()).toContain(base.trim());
    }
  });
});
