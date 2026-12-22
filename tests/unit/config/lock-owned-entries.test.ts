import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readLock, writeLock } from '../../../src/config/core/lock.js';
import {
  buildOwnedEntries,
  nextOwnedEntries,
  parseOwnedEntries,
} from '../../../src/config/core/lock-owned-entries.js';
import type { GenerateResult, LockFile } from '../../../src/core/types.js';

const A = { mcpServers: ['one'] };
const B = { mcp: ['two'], permission: ['bash'] };

const result = (
  path: string,
  ownedEntries?: Record<string, string[]>,
  status: GenerateResult['status'] = 'updated',
): GenerateResult => ({
  target: 't',
  path,
  content: '',
  status,
  ...(ownedEntries ? { ownedEntries } : {}),
});

describe('parseOwnedEntries', () => {
  it('reads the map and drops what is not one', () => {
    expect(
      parseOwnedEntries({ 'b.json': B, 'a.json': A, bad: 7, half: { x: 'no', y: ['ok', 1] } }),
    ).toEqual({ 'a.json': A, 'b.json': B, half: { y: ['ok'] } });
  });

  it.each([undefined, null, [], 'x', {}, { 'a.json': {} }, { 'a.json': { mcp: [] } }])(
    'is undefined for %j',
    (raw) => {
      expect(parseOwnedEntries(raw)).toBeUndefined();
    },
  );
});

describe('buildOwnedEntries', () => {
  it('collects claims by forward-slash path, also those with nothing left', () => {
    expect(
      buildOwnedEntries([
        result('x\\b.json', B),
        result('a.json', { mcpServers: [] }),
        result('plain.md'),
      ]),
    ).toEqual({ 'x/b.json': B, 'a.json': { mcpServers: [] } });
  });
});

describe('nextOwnedEntries', () => {
  const previous = { 'a.json': A, 'b.json': B };

  it('replaces the record of a claimed file, also with nothing', () => {
    expect(
      nextOwnedEntries(previous, { 'a.json': { mcpServers: [] }, 'c.json': A }, () => true),
    ).toEqual({ 'b.json': B, 'c.json': A });
    expect(nextOwnedEntries({ 'a.json': A }, { 'a.json': {} }, () => true)).toBeUndefined();
  });

  it('keeps the record of an unclaimed file only while it exists', () => {
    expect(nextOwnedEntries(previous, {}, (path) => path === 'b.json')).toEqual({ 'b.json': B });
    expect(nextOwnedEntries(previous, {}, () => false)).toBeUndefined();
    expect(nextOwnedEntries(undefined, {}, () => true)).toBeUndefined();
  });
});

describe('owned_entries in the lock file', () => {
  let dir = '';
  const lock: LockFile = {
    generatedAt: 'now',
    generatedBy: 'me',
    libVersion: '1',
    checksums: {},
    extends: {},
    packs: {},
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'am-lock-owned-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('round-trips', async () => {
    await writeLock(dir, { ...lock, ownedEntries: { 'a.json': A } });
    expect((await readLock(dir))?.ownedEntries).toEqual({ 'a.json': A });
  });

  it('has no key when there is nothing to record', async () => {
    await writeLock(dir, lock);
    expect(readFileSync(join(dir, '.lock'), 'utf8')).not.toContain('owned_entries');
    expect((await readLock(dir))?.ownedEntries).toBeUndefined();
  });
});
