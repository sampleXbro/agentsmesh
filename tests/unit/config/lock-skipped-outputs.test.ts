import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildSkippedOutputs,
  nextSkippedOutputs,
  parseSkippedOutputs,
} from '../../../src/config/core/lock-skipped-outputs.js';
import { readLock, writeLock } from '../../../src/config/core/lock.js';
import type { LockFile } from '../../../src/core/types.js';

const FACTORY = { target: 'factory-droid', reason: 'hooks.json is invalid' };
const CLINE = { target: 'cline', reason: 'dispatcher was edited' };

describe('skipped_outputs map', () => {
  it('keeps only well-formed entries', () => {
    expect(
      parseSkippedOutputs({ 'a.json': FACTORY, 'b.json': 'x', 'c.json': { reason: 'no target' } }),
    ).toEqual({ 'a.json': FACTORY });
    expect(parseSkippedOutputs({})).toBeUndefined();
    expect(parseSkippedOutputs(['a.json'])).toBeUndefined();
  });

  it('records skipped results only, keyed by forward-slash path', () => {
    expect(
      buildSkippedOutputs([
        { target: 'cline', path: 'AGENTS.md', content: '#', status: 'created' },
        {
          target: 'factory-droid',
          path: '.factory\\hooks.json',
          content: '',
          status: 'skipped',
          skipReason: 'hooks.json is invalid',
        },
      ]),
    ).toEqual({ '.factory/hooks.json': FACTORY });
  });

  it('replaces entries of generated targets and keeps those of left-out targets', () => {
    const previous = { 'cline.cjs': CLINE, '.factory/hooks.json': FACTORY };
    expect(nextSkippedOutputs(previous, {}, ['cline'])).toEqual({ 'cline.cjs': CLINE });
    expect(nextSkippedOutputs(previous, {}, [])).toBeUndefined();
    expect(
      nextSkippedOutputs(previous, {}, ['cline'], { 'cline.cjs': 'sha256:1' }),
    ).toBeUndefined();
    expect(nextSkippedOutputs(undefined, { 'a.json': FACTORY }, [])).toEqual({ 'a.json': FACTORY });
  });
});

describe('skipped_outputs in the lock file', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'am-lock-skipped-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const lock: LockFile = {
    generatedAt: '2026-01-01T00:00:00.000Z',
    generatedBy: 'test',
    libVersion: '1.0.0',
    checksums: {},
    extends: {},
    packs: {},
    outputs: {},
  };

  it('round-trips the map', async () => {
    await writeLock(dir, { ...lock, skippedOutputs: { '.factory/hooks.json': FACTORY } });
    expect((await readLock(dir))?.skippedOutputs).toEqual({ '.factory/hooks.json': FACTORY });
  });

  it('is undefined when the lock has no skipped outputs', async () => {
    await writeLock(dir, lock);
    expect((await readLock(dir))?.skippedOutputs).toBeUndefined();
  });
});
