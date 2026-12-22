import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse, stringify } from 'yaml';
import type { ImportResult } from '../../../../src/core/types.js';
import { ROVODEV_GLOBAL_CONFIG_FILE } from '../../../../src/targets/rovodev/constants.js';
import { describe, it, expect } from 'vitest';
import { importRovoPermissions } from '../../../../src/targets/rovodev/permissions.js';

describe('Rovo permissions import preserves user policy', () => {
  async function withProject(run: (root: string) => Promise<void>): Promise<void> {
    const root = await mkdtemp(join(tmpdir(), 'am-rovo-permissions-'));
    try {
      await run(root);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  }

  async function seed(path: string, text: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }

  it('merges supported native decisions without losing canonical settings and unrelated policies', async () => {
    await withProject(async (root) => {
      const source = join(root, ROVODEV_GLOBAL_CONFIG_FILE);
      const dest = join(root, '.agentsmesh/permissions.yaml');
      await seed(
        source,
        stringify({
          toolPermissions: {
            tools: { open_files: 'allow', grep: 'ask', create_file: 'deny' },
            bash: { default: 'deny', commands: [{ command: 'pwd', permission: 'ask' }] },
          },
        }),
      );
      await seed(dest, stringify({ allow: ['Fetch'], deny: ['Read'], ask: [3], owner: 'team' }));
      const result: ImportResult[] = [];
      await importRovoPermissions(root, result);
      expect(parse(await readFile(dest, 'utf8'))).toEqual({
        allow: ['Fetch'],
        ask: ['Grep', 'Bash(pwd)'],
        deny: ['Read', 'create_file', 'Bash'],
        owner: 'team',
      });
      expect(result).toEqual([
        {
          fromTool: 'rovodev',
          fromPath: source,
          toPath: '.agentsmesh/permissions.yaml',
          feature: 'permissions',
        },
      ]);
    });
  });

  it.each([undefined, '[', 'false', 'toolPermissions: true'])(
    'does not generate canonical permissions from missing or invalid settings (%s)',
    async (raw) => {
      await withProject(async (root) => {
        if (raw !== undefined) await seed(join(root, ROVODEV_GLOBAL_CONFIG_FILE), raw);
        const result: ImportResult[] = [];
        await importRovoPermissions(root, result);
        expect(result).toEqual([]);
        await expect(readFile(join(root, '.agentsmesh/permissions.yaml'))).rejects.toMatchObject({
          code: 'ENOENT',
        });
      });
    },
  );

  it('does not replace malformed canonical YAML', async () => {
    await withProject(async (root) => {
      const dest = join(root, '.agentsmesh/permissions.yaml');
      await seed(join(root, ROVODEV_GLOBAL_CONFIG_FILE), 'toolPermissions: {tools: {grep: ask}}');
      await seed(dest, 'allow: [');
      const result: ImportResult[] = [];
      await importRovoPermissions(root, result);
      expect(result).toEqual([]);
      expect(await readFile(dest, 'utf8')).toBe('allow: [');
    });
  });
});
