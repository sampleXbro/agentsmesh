import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';
import { cleanupEmptyRovoCommandProjection as cleanup } from '../../../../src/targets/rovodev/settings-cleanup.js';
import { mergeRovodevConfig } from '../../../../src/targets/rovodev/settings.js';
import { ROVODEV_GLOBAL_CONFIG_FILE as path } from '../../../../src/targets/rovodev/constants.js';
import type { CanonicalFiles } from '../../../../src/core/types.js';

it('schedules cleanup only for an existing receipt and absent permission projection', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rovo-provenance-'));
  const config: CanonicalFiles = {
    rules: [],
    commands: [],
    agents: [],
    skills: [],
    ignore: [],
    mcp: null,
    hooks: null,
    permissions: null,
  };
  const features = new Set(['permissions']);
  try {
    expect(await cleanup(config, root, features)).toEqual([]);
    await mkdir(join(root, '.rovodev'));
    await writeFile(join(root, path), 'theme: dark\n');
    expect(await cleanup(config, root, features)).toEqual([]);
    const native = mergeRovodevConfig(
      null,
      'toolPermissions: {bash: {commands: [{command: fixture, permission: allow}]}}',
    );
    await writeFile(join(root, path), native);
    const empty = [
      { target: 'rovodev', path, status: 'updated', content: 'toolPermissions: {}\n' },
    ];
    expect(await cleanup(config, root, features)).toEqual(empty);
    expect(await cleanup({ ...config, permissions: { allow: [] } }, root, features)).toEqual(empty);
    const enabled = { ...config, permissions: { allow: ['Read'] } };
    expect(await cleanup(enabled, root, features)).toEqual([]);
    expect(await cleanup(enabled, root, new Set())).toEqual(empty);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
