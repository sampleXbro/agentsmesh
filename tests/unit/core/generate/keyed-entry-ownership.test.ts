import { describe, expect, it } from 'vitest';
import {
  createOwnedEntryLedger,
  mergeOwnedEntries,
} from '../../../../src/core/generate/keyed-entry-ownership.js';

describe('mergeOwnedEntries', () => {
  const base = { ours: { command: 'a' }, theirs: { command: 'b' } };

  it('revokes only names the previous run wrote', () => {
    expect(mergeOwnedEntries(base, {}, ['ours'])).toEqual({ theirs: { command: 'b' } });
  });

  it('removes nothing without a record', () => {
    expect(mergeOwnedEntries(base, {}, undefined)).toEqual(base);
  });

  it('keeps an entry the user switched off, whichever flag the tool uses', () => {
    const off = { a: { disabled: true }, b: { enabled: false }, c: { enabled: true } };
    expect(mergeOwnedEntries(off, {}, ['a', 'b', 'c'])).toEqual({
      a: { disabled: true },
      b: { enabled: false },
    });
  });

  it('takes the generated value of a shared entry when nothing combines the two', () => {
    const next = { ours: { command: 'new' } };
    expect(mergeOwnedEntries(base, next, ['ours'])).toEqual({ ...base, ...next });
  });

  it('updates in place, appends new entries and combines shared ones', () => {
    const merged = mergeOwnedEntries(
      base,
      { added: 1, ours: { command: 'new' } },
      ['ours'],
      (current, next) => ({ ...(current as object), ...(next as object), combined: true }),
    );
    expect(Object.entries(merged)).toEqual([
      ['ours', { command: 'new', combined: true }],
      ['theirs', { command: 'b' }],
      ['added', 1],
    ]);
  });

  it('handles a server named __proto__ as plain data', () => {
    const hostile = JSON.parse('{"__proto__": {"command": "x"}}') as Record<string, unknown>;
    const merged = mergeOwnedEntries(hostile, {}, undefined);
    expect(Object.keys(merged)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
  });
});

describe('createOwnedEntryLedger', () => {
  it('separates "no record" from "recorded nothing here"', () => {
    expect(createOwnedEntryLedger(undefined).previous('mcpServers')).toBeUndefined();
    const ledger = createOwnedEntryLedger({ mcpServers: ['a'] });
    expect(ledger.previous('mcpServers')).toEqual(['a']);
    expect(ledger.previous('permission')).toEqual([]);
  });

  it('collects claims, including those of an earlier pending result', () => {
    const ledger = createOwnedEntryLedger(undefined, { mcpServers: ['b'] });
    ledger.claim('mcpServers', ['a', 'b']);
    ledger.claim('permission', []);
    expect(ledger.claimed()).toEqual({ mcpServers: ['a', 'b'], permission: [] });
    expect(createOwnedEntryLedger(undefined).claimed()).toBeUndefined();
  });
});
