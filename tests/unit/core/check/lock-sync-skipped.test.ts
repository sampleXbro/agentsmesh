/** `checkLockSync` reports the outputs the last generate refused to write. */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { check, loadConfig, type LockSyncReport } from '../../../../src/public/index.js';
import { buildChecksums, writeLock } from '../../../../src/config/core/lock.js';

const REASON = 'it is not valid JSON';
let root = '';
let canonicalDir = '';

async function lockWith(target: string): Promise<void> {
  await writeLock(canonicalDir, {
    generatedAt: '2026-01-01T00:00:00Z',
    generatedBy: 'test',
    libVersion: '0.0.1',
    checksums: await buildChecksums(canonicalDir),
    extends: {},
    packs: {},
    outputs: {},
    skippedOutputs: { '.factory/hooks.json': { target, reason: REASON } },
  });
}

async function report(rootBase?: string): Promise<LockSyncReport> {
  const { config } = await loadConfig(root);
  return check({ config, configDir: root, canonicalDir, ...(rootBase ? { rootBase } : {}) });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-sync-skipped-'));
  canonicalDir = join(root, '.agentsmesh');
  mkdirSync(join(canonicalDir, 'rules'), { recursive: true });
  mkdirSync(join(root, '.factory'));
  writeFileSync(join(canonicalDir, 'rules', '_root.md'), '# Root\n');
  writeFileSync(join(root, '.factory', 'hooks.json'), '{ not json');
  writeFileSync(
    join(root, 'agentsmesh.yaml'),
    'version: 1\ntargets: [factory-droid]\nfeatures: [hooks]\n',
  );
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('public check() — outputsSkipped', () => {
  it('is drift, with the reason, and the file is not untracked as well', async () => {
    await lockWith('factory-droid');

    const result = await report(root);

    expect(result.outputsSkipped).toEqual([
      { path: '.factory/hooks.json', target: 'factory-droid', reason: REASON },
    ]);
    expect(result.outputsUntracked).toEqual([]);
    expect([result.inSync, result.outputDrift, result.canonicalDrift]).toEqual([
      false,
      true,
      false,
    ]);
  });

  it('ignores a target that left the config', async () => {
    await lockWith('trae');

    const result = await report(root);

    expect([result.inSync, result.outputsSkipped]).toEqual([true, []]);
  });

  it('is empty when outputs are not verified', async () => {
    await lockWith('factory-droid');

    const result = await report();

    expect([result.inSync, result.outputsSkipped]).toEqual([true, []]);
  });
});
