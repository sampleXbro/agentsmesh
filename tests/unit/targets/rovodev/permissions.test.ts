import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse, stringify } from 'yaml';
import type { ImportResult } from '../../../../src/core/types.js';
import { ROVODEV_GLOBAL_CONFIG_FILE } from '../../../../src/targets/rovodev/constants.js';
import { describe, it, expect } from 'vitest';
import {
  buildToolPermissions,
  importRovoPermissions,
  parseRovoPermissions,
} from '../../../../src/targets/rovodev/permissions.js';

describe('Rovo Dev toolPermissions', () => {
  it('only emits documented exact-match tool keys', () => {
    expect(
      buildToolPermissions({
        allow: ['Read', 'Grep'],
        deny: ['WebFetch', 'Read(./.env)', 'Bash()'],
      }),
    ).toEqual({
      tools: { open_files: 'allow', grep: 'allow' },
    });
    expect(buildToolPermissions({ allow: [], deny: ['Read(./.env)'] })).toBeNull();
  });

  it('uses a sibling Bash section and escapes exact and boundary-safe prefix commands', () => {
    const parsed = buildToolPermissions({
      allow: ['Bash(test.v1 --list)'],
      deny: ['Bash', 'Bash(git push:*)'],
      ask: ['Bash(git status:*)'],
    });
    expect(parsed).toEqual({
      bash: {
        default: 'deny',
        commands: [
          { command: String.raw`^git push(?:\s+.*)?$`, permission: 'deny' },
          { command: String.raw`^git status(?:\s+.*)?$`, permission: 'ask' },
          { command: String.raw`^test\.v1 --list$`, permission: 'allow' },
        ],
      },
    });
    expect(parseRovoPermissions(parsed)).toEqual({
      allow: ['Bash(test.v1 --list)'],
      deny: ['Bash', 'Bash(git push:*)'],
      ask: ['Bash(git status:*)'],
    });
    const deny = new RegExp(String.raw`^git push(?:\s+.*)?$`);
    expect(deny.test('git push --dry-run')).toBe(true);
    expect(deny.test('git pushing')).toBe(false);
  });

  it('imports native exact commands but does not invent canonical equivalents for arbitrary regex', () => {
    expect(
      parseRovoPermissions({
        tools: { open_files: 'allow', grep: 'ask', unknown_tool: 'allow' },
        bash: {
          commands: [
            { command: 'pwd', permission: 'allow' },
            { command: 'git.*', permission: 'deny' },
          ],
        },
      }),
    ).toEqual({ allow: ['Read', 'Bash(pwd)'], ask: ['Grep'], deny: [] });
  });
});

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

  it('ignores malformed native decisions but imports exact supported entries', () => {
    expect(parseRovoPermissions(null)).toBeNull();
    expect(
      parseRovoPermissions({ tools: { open_files: 'unknown' }, bash: { default: false } }),
    ).toBeNull();
    expect(
      parseRovoPermissions({
        tools: { create_file: 'ask', grep: 'deny', open_files: true },
        bash: {
          default: 'ask',
          commands: [
            null,
            { command: 1, permission: 'allow' },
            { command: 'pwd', permission: 'unknown' },
            { command: '^git.*$', permission: 'allow' },
            { command: '^pwd$', permission: 'deny' },
          ],
        },
      }),
    ).toEqual({ allow: [], ask: ['create_file', 'Bash'], deny: ['Grep', 'Bash(pwd)'] });
  });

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
