import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { CanonicalFiles, Hooks, ImportResult } from '../../../../src/core/types.js';
import { FACTORY_DROID_HOOK_OWNERSHIP } from '../../../../src/targets/factory-droid/constants.js';
import { generateFactoryHooks } from '../../../../src/targets/factory-droid/hooks-format.js';
import { importFactoryNativeHooks } from '../../../../src/targets/factory-droid/hooks-import.js';
import { emitFactoryNativeHooks } from '../../../../src/targets/factory-droid/hooks.js';
import { lintHooks } from '../../../../src/targets/factory-droid/lint.js';

const hookFile = '.factory/hooks.json';
const settings = '.factory/settings.json';
const legacy = '.factory/hooks/hooks.json';
const owner = FACTORY_DROID_HOOK_OWNERSHIP;
const stopHook = { matcher: '', command: 'echo done', timeout: 1 };
function canonical(hooks: Hooks | null): CanonicalFiles {
  return {
    rules: [],
    commands: [],
    agents: [],
    skills: [],
    ignore: [],
    permissions: null,
    mcp: null,
    hooks,
  };
}

function native(command: string): { type: string; command: string } {
  return { type: 'command', command };
}

async function fixture(
  run: (root: string, seed: (path: string, data: unknown) => Promise<void>) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'am-factory-hooks-'));
  try {
    await run(root, async (path, data) => {
      const file = join(root, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, typeof data === 'string' ? data : JSON.stringify(data));
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function generate(root: string, hooks: Hooks | null): ReturnType<typeof emitFactoryNativeHooks> {
  return emitFactoryNativeHooks(canonical(hooks), root, 'project', new Set(['hooks']));
}

describe('Factory native hook projection and discovery', () => {
  it('writes whole-second timeouts, omits unsupported matchers, and diagnoses dropped handlers', () => {
    const input = canonical({
      Stop: [stopHook, { matcher: 'OnlyThisTool', command: 'echo ignored' }],
      Notification: [
        { matcher: '*', command: 'echo first', timeout: 0 },
        { matcher: '*', command: 'echo second', timeout: 2147484 },
        { matcher: '*', command: 'echo third', timeout: 0.5 },
        { matcher: '*', command: 'echo fourth', timeout: 2147483 },
      ],
    });
    const warning = { level: 'warning', file: '.agentsmesh/hooks.yaml', target: 'factory-droid' };
    expect(lintHooks(input)).toEqual([
      {
        ...warning,
        message: 'Factory does not support these hook events, handlers or matchers: Stop.',
      },
      {
        ...warning,
        message:
          'Factory Droid takes hook timeouts in whole seconds, so these are rounded up: Notification "echo third" (0.5 to 1).',
      },
    ]);
    const [file] = generateFactoryHooks(input);
    expect(JSON.parse(file!.content)).toEqual({
      Stop: [{ hooks: [{ ...native('echo done'), timeout: 1 }] }],
      Notification: [
        { matcher: '*', hooks: [native('echo first')] },
        { matcher: '*', hooks: [native('echo second')] },
        { matcher: '*', hooks: [{ ...native('echo third'), timeout: 1 }] },
        { matcher: '*', hooks: [{ ...native('echo fourth'), timeout: 2147483 }] },
      ],
    });
  });

  it.each([
    [hookFile, '['],
    [hookFile, '[]'],
    [owner, 'null'],
    [legacy, { Stop: [{ hooks: [native('echo user')] }] }],
    [hookFile, { hooks: [] }],
    [hookFile, { hooks: { Stop: false } }],
    [hookFile, { hooks: { Unknown: [{ hooks: [] }] } }],
    [hookFile, { hooks: { Stop: [true] } }],
    [hookFile, { hooks: { Stop: [{ hooks: [native('echo different')] }] } }],
  ])(
    'does not replace invalid or independently authored legacy data in %s (%j)',
    async (path, data) => {
      await fixture(async (root, seed) => {
        await seed(path as string, data);
        const keptOwnership = {
          target: 'factory-droid',
          path: owner,
          content: data,
          currentContent: data,
          status: 'unchanged',
        };
        expect(await generate(root, { Stop: [stopHook] })).toEqual([
          expect.objectContaining({
            path: hookFile,
            status: 'skipped',
            skipReason: expect.stringContaining('manual migration'),
          }),
          ...(path === owner ? [keptOwnership] : []),
        ]);
      });
    },
  );

  it('keeps the ownership record when the hooks file cannot be merged', async () => {
    await fixture(async (root, seed) => {
      await seed(hookFile, '{ broken');
      await seed(owner, { Stop: ['abc'] });
      const results = await generate(root, { Stop: [stopHook] });
      expect(results.map(({ path, status }) => [path, status])).toEqual([
        [hookFile, 'skipped'],
        [owner, 'unchanged'],
      ]);
      expect(results[1]!.content).toBe('{"Stop":["abc"]}');
    });
  });

  it('migrates only the matching old wrapper, preserving the disable flag and native metadata', async () => {
    await fixture(async (root, seed) => {
      const group = { hooks: [{ ...native('echo done'), timeout: 1 }] };
      await seed(hookFile, {
        hooks: { hooksDisabled: true, Stop: [{ ...group, matcher: '' }] },
        version: 1,
      });
      const result = await generate(root, { Stop: [stopHook] });
      expect(result.map(({ path }) => path)).toEqual([hookFile, owner]);
      expect(JSON.parse(result[0]!.content)).toEqual({
        Stop: [group],
        hooksDisabled: true,
        version: 1,
      });
    });
  });

  it('does not shadow a user event from settings.json when no standalone event exists', async () => {
    await fixture(async (root, seed) => {
      await seed(settings, { hooks: { Stop: [{ hooks: [native('echo keep')] }] } });
      const result = await generate(root, {
        Stop: [stopHook],
        SessionEnd: [{ matcher: '*', command: 'echo session' }],
      });
      expect(JSON.parse(result[0]!.content)).toEqual({
        SessionEnd: [{ matcher: '*', hooks: [native('echo session')] }],
      });
      expect(result.map(({ path, status }) => [path, status])).toEqual([
        [hookFile, 'created'],
        [owner, 'created'],
        [settings, 'skipped'],
      ]);
    });
  });

  it('imports only representable enabled terminal hooks from legacy/native layers', async () => {
    await fixture(async (root, seed) => {
      await seed(settings, {
        hooks: { hooksDisabled: true, Stop: [{ hooks: [native('echo old')] }] },
      });
      await seed('.factory/settings.local.json', { hooks: { hooksDisabled: false } });
      await seed(legacy, {
        hooks: {
          Stop: [{ hooks: [native('echo wrapped')] }],
          Unknown: [{ hooks: [native('echo unknown')] }],
        },
        Stop: [
          null,
          { hooks: { type: 'command' } },
          { matcher: false, hooks: [native('echo none')] },
          { commandRegex: '^never$', hooks: [native('echo gated')] },
          {
            matcher: null,
            commandRegex: null,
            hooks: [
              false,
              { type: 'prompt', command: 'not a native command' },
              { type: 'command', command: 4 },
              { ...native('echo failure'), onFailure: 'warn' },
              { ...native('echo guarded'), preserveRiskLevel: true },
              { ...native('echo canonical'), timeout: 2, onFailure: null, preserveRiskLevel: null },
            ],
          },
        ],
      });
      const results: ImportResult[] = [];
      await importFactoryNativeHooks(root, results);
      expect(results).toEqual([
        {
          fromTool: 'factory-droid',
          fromPath: join(root, legacy),
          toPath: '.agentsmesh/hooks.yaml',
          feature: 'hooks',
        },
      ]);
      expect(parse(await readFile(join(root, '.agentsmesh/hooks.yaml'), 'utf8'))).toEqual({
        Stop: [{ matcher: '*', type: 'command', command: 'echo canonical', timeout: 2 }],
      });
    });
  });

  it('does not import hooks disabled in local settings', async () => {
    await fixture(async (root, seed) => {
      await seed(hookFile, { Stop: [{ hooks: [native('echo user')] }] });
      await seed('.factory/settings.local.json', { hooks: { hooksDisabled: true } });
      const results: ImportResult[] = [];
      await importFactoryNativeHooks(root, results);
      expect(results).toEqual([]);
      await expect(readFile(join(root, '.agentsmesh/hooks.yaml'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    });
  });
});
