import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rovoSettingsExtras as extras } from '../../../../src/targets/rovodev/settings-cleanup.js';
import { descriptor } from '../../../../src/targets/rovodev/index.js';
import { mergeRovodevConfig } from '../../../../src/targets/rovodev/settings.js';
import { ROVODEV_GLOBAL_CONFIG_FILE as path } from '../../../../src/targets/rovodev/constants.js';
import type { CanonicalFiles } from '../../../../src/core/types.js';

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
const enabled: CanonicalFiles = { ...config, permissions: { deny: ['Read'] } };
const features = new Set(['permissions']);
const empty = [
  {
    target: 'rovodev',
    path,
    status: 'updated',
    content: 'toolPermissions: {}\n',
    isCleanup: true,
  },
];
const skipped = [
  {
    target: 'rovodev',
    path,
    status: 'skipped',
    content: '',
    skipReason:
      'Rovo Dev .rovodev/config.yml is not a YAML map agentsmesh can edit. Fix it, then generate again.',
  },
];

describe('Rovo config.yml extras', () => {
  let root = '';

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'rovo-provenance-'));
    await mkdir(join(root, '.rovodev'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('has nothing to do without a file, a receipt or a projection', async () => {
    expect(await extras(config, root, features)).toEqual([]);
    expect(await extras(enabled, root, features)).toEqual([]);
    await writeFile(join(root, path), 'theme: dark\n');
    expect(await extras(config, root, features)).toEqual([]);
    expect(await extras(enabled, root, features)).toEqual([]);
  });

  it.each([
    'toolPermissions: {bash: {commands: [{command: fixture, permission: allow}]}}',
    'toolPermissions: {bash: {default: allow}}',
    'toolPermissions: {tools: {open_files: allow}}',
  ])('takes back owned values once canonical projects no permissions: %s', async (projected) => {
    await writeFile(join(root, path), mergeRovodevConfig(null, projected));
    expect(await extras(config, root, features)).toEqual(empty);
    expect(await extras({ ...config, permissions: { allow: [] } }, root, features)).toEqual(empty);
    expect(await extras(enabled, root, features)).toEqual([]);
    expect(await extras(enabled, root, new Set())).toEqual(empty);
  });

  it.each(['tools: [', 'a: 1\na: 2\n', '- list\n', 'plain text', 'tools: *missing\n'])(
    'reports a file it cannot edit instead of dropping a deny in silence: %s',
    async (broken) => {
      await writeFile(join(root, path), broken);
      expect(await extras(enabled, root, features)).toEqual(skipped);
      expect(await extras(config, root, features)).toEqual([]);
      const [projected] = descriptor.emitScopedSettings(enabled, 'global', features);
      expect(mergeRovodevConfig(broken, projected!.content)).toBe(broken);
    },
  );

  it('reports a broken file that still holds receipts it should take back', async () => {
    const owned = mergeRovodevConfig(null, 'toolPermissions: {bash: {default: allow}}');
    await writeFile(join(root, path), `${owned}theme: [\n`);
    expect(await extras(config, root, features)).toEqual(skipped);
  });

  it('runs only in global scope', async () => {
    await writeFile(join(root, path), 'tools: [');
    const run = descriptor.globalSupport.scopeExtras;
    expect(await run(enabled, root, 'project', features)).toEqual([]);
    expect(await run(enabled, root, 'global', features)).toEqual(skipped);
  });
});
