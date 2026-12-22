/** Edits to a JSON file with comments that leave everything else in it as it is. */

import { applyEdits, findNodeAtLocation, modify, parseTree } from 'jsonc-parser';

type JsonPath = Array<string | number>;

export interface JsoncDraft {
  /**
   * Write `value` at `path`, or remove it when undefined. `prior` is what is there now.
   * A new key goes last, or to position `at`.
   */
  set(path: JsonPath, value: unknown, prior: unknown, at?: number): void;
  text(): string;
}

/**
 * Remove a property that others follow. `modify` would also take the comments up to
 * the next one. Null for the last property, where it does not.
 */
function withoutProperty(text: string, path: JsonPath): string | null {
  const property = findNodeAtLocation(
    parseTree(text) ?? { type: 'null', offset: 0, length: 0 },
    path,
  )?.parent;
  if (property?.type !== 'property') return null;
  const comma = /^\s*,[ \t]*/.exec(text.slice(property.offset + property.length));
  if (comma === null) return null;
  const rest = text.slice(property.offset + property.length + comma[0].length);
  const before = text.slice(0, property.offset);
  // The line is empty now, so it goes too.
  return /^\r?\n/.test(rest) ? before.replace(/\r?\n[ \t]*$/, '') + rest : before + rest;
}

export function draftJsonc(initial: string): JsoncDraft {
  let text = initial;
  return {
    set(path, value, prior, at) {
      // Key order counts: in a permission map the last rule that matches can win.
      if (JSON.stringify(value) === JSON.stringify(prior)) return;
      const removed = value === undefined ? withoutProperty(text, path) : null;
      if (removed !== null) {
        text = removed;
        return;
      }
      const formattingOptions = { insertSpaces: true, tabSize: 2 };
      const getInsertionIndex = at === undefined ? undefined : (): number => at;
      text = applyEdits(text, modify(text, path, value, { formattingOptions, getInsertionIndex }));
    },
    text: () => text,
  };
}
