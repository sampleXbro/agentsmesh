/** `writeLockFile` records the outputs a run refused to write, and forgets them when they are fixed. */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeLockFile } from '../../../../src/cli/commands/generate-lock.js';
import { readLock } from '../../../../src/config/core/lock.js';
import type { SkippedOutputMap } from '../../../../src/config/core/lock-skipped-outputs.js';

const A = { target: 'tool-a', reason: 'it is not valid JSON' };
const B = { target: 'tool-b', reason: 'you edited it' };

let configDir = '';
let canonicalDir = '';

interface Run {
  outputs?: Record<string, string>;
  skipped?: SkippedOutputMap;
  /** Enabled targets a `--targets` run left out; set for a filtered run. */
  leftOut?: string[];
}

function run({ outputs = {}, skipped = {}, leftOut }: Run): Promise<boolean> {
  return writeLockFile(
    { canonicalDir, configDir, rootBase: configDir },
    [],
    outputs,
    leftOut !== undefined,
    leftOut ?? [],
    { skipped },
  );
}

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'am-lock-skipped-'));
  canonicalDir = join(configDir, '.agentsmesh');
  mkdirSync(join(canonicalDir, 'rules'), { recursive: true });
  writeFileSync(join(canonicalDir, 'rules', '_root.md'), '# Root\n');
});

afterEach(() => rmSync(configDir, { recursive: true, force: true }));

describe('writeLockFile — skipped outputs', () => {
  it('records them, and leaves the lock alone while nothing changes', async () => {
    expect(await run({ skipped: { 'a.json': A } })).toBe(true);
    expect((await readLock(canonicalDir))?.skippedOutputs).toEqual({ 'a.json': A });

    expect(await run({ skipped: { 'a.json': A } })).toBe(false);
  });

  it('rewrites the lock when only the reason changed', async () => {
    await run({ skipped: { 'a.json': A } });

    expect(await run({ skipped: { 'a.json': { ...A, reason: 'new' } } })).toBe(true);
    expect((await readLock(canonicalDir))?.skippedOutputs).toEqual({
      'a.json': { ...A, reason: 'new' },
    });
  });

  it('forgets an entry once a full run writes the file', async () => {
    await run({ skipped: { 'a.json': A } });

    expect(await run({ outputs: { 'a.json': 'sha256:1' } })).toBe(true);
    const lock = await readLock(canonicalDir);
    expect(lock?.outputs).toEqual({ 'a.json': 'sha256:1' });
    expect(lock?.skippedOutputs).toBeUndefined();
  });

  it('a filtered run keeps the entries of the targets it left out', async () => {
    await run({ skipped: { 'a.json': A, 'b.json': B } });

    await run({ outputs: { 'a.json': 'sha256:1' }, leftOut: ['tool-b'] });

    const lock = await readLock(canonicalDir);
    expect(lock?.skippedOutputs).toEqual({ 'b.json': B });
    expect(lock?.outputs).toEqual({ 'a.json': 'sha256:1' });
  });

  it('a filtered run drops the old hash of a file it skipped', async () => {
    await run({ outputs: { 'a.json': 'sha256:1', 'b.json': 'sha256:2' } });

    await run({ skipped: { 'a.json': A }, leftOut: ['tool-b'] });

    const lock = await readLock(canonicalDir);
    expect(lock?.outputs).toEqual({ 'b.json': 'sha256:2' });
    expect(lock?.skippedOutputs).toEqual({ 'a.json': A });
  });
});
