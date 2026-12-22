import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildOutputChecksums } from '../../../../src/config/core/lock-outputs.js';
import { writeLock } from '../../../../src/config/core/lock.js';
import type { CanonicalFiles, GenerateResult, Hooks } from '../../../../src/core/types.js';
import { importFactoryNativeHooks } from '../../../../src/targets/factory-droid/hooks-import.js';
import { emitScopeExtras } from '../../../../src/core/generate/scope-extras.js';
import { emitFactoryNativeHooks } from '../../../../src/targets/factory-droid/hooks.js';

const HOOKS = '.factory/hooks.json';
const OWNER = '.factory/.agentsmesh-hook-ownership.json';
const SETTINGS = '.factory/settings.json';

let root = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-factory-lifecycle-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(path: string, data: unknown): string {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  return text;
}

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

/** One generate run; its results are on disk afterwards. */
async function generate(hooks: Hooks | null, features = ['hooks']): Promise<GenerateResult[]> {
  const files = canonical(hooks);
  const results = await emitFactoryNativeHooks(files, root, 'project', new Set(features));
  for (const { path, content, status } of results) if (status !== 'skipped') put(path, content);
  return results;
}

async function importHooks(): Promise<Hooks> {
  await importFactoryNativeHooks(root, []);
  return parse(readFileSync(join(root, '.agentsmesh/hooks.yaml'), 'utf8')) as Hooks;
}

function read(path: string): unknown {
  return JSON.parse(readFileSync(join(root, path), 'utf8'));
}

/** Records `content` as the last generated content of the hooks file. */
async function lockHooksFile(content: string): Promise<void> {
  mkdirSync(join(root, '.agentsmesh'), { recursive: true });
  await writeLock(join(root, '.agentsmesh'), {
    generatedAt: '',
    generatedBy: '',
    libVersion: '0.44.0',
    checksums: {},
    extends: {},
    packs: {},
    outputs: buildOutputChecksums([
      { target: 'factory-droid', path: HOOKS, content, status: 'created' },
    ]),
  });
}

const run = (command: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'command',
  command,
  ...extra,
});

describe('Factory hooks: import, then generate', () => {
  it.each([
    ['a matcherless group', { PreToolUse: [{ hooks: [run('a')] }] }],
    ['an empty matcher', { Stop: [{ matcher: '', hooks: [run('a', { timeout: 5 })] }] }],
    [
      'a multi-handler group',
      { PreToolUse: [{ matcher: 'Execute', hooks: [run('a'), run('b', { timeout: 9 })] }] },
    ],
    ['a fractional timeout', { Stop: [{ hooks: [run('a', { timeout: 1.5 })] }] }],
    ['a null matcher', { PreToolUse: [{ matcher: null, hooks: [run('a')] }] }],
    ['a command with spaces around it', { PreToolUse: [{ hooks: [run(' a ')] }] }],
  ])('leaves %s of the user alone, twice', async (_label, native) => {
    const before = put(HOOKS, native);
    for (const _cycle of [1, 2]) {
      const results = await generate(await importHooks());
      expect(results).toEqual([
        {
          target: 'factory-droid',
          path: HOOKS,
          content: before,
          currentContent: before,
          status: 'unchanged',
          isCleanup: true,
        },
      ]);
      expect(existsSync(join(root, OWNER))).toBe(false);
    }
  });

  it('writes nothing when settings.json already runs every canonical hook', async () => {
    put(SETTINGS, { hooks: { Stop: [{ hooks: [run('a'), run('b')] }] } });
    expect(await generate(await importHooks())).toEqual([]);
    expect(existsSync(join(root, HOOKS))).toBe(false);
  });
});

describe('Factory hooks: a file written by versions up to 0.44', () => {
  const oldFile = {
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [run('old command', { timeout: 1.5 })] }],
      SubagentStart: [{ matcher: '*', hooks: [run('no Factory event')] }],
    },
  };
  const current: Hooks = { PreToolUse: [{ matcher: 'Bash', command: 'new command' }] };
  const expected = { PreToolUse: [{ matcher: 'Bash', hooks: [run('new command')] }] };

  it('migrates an untouched old wrapper that holds an unsupported event', async () => {
    await lockHooksFile(put(HOOKS, oldFile));
    const results = await generate(current);
    expect(results.map(({ path, status }) => [path, status])).toEqual([
      [HOOKS, 'updated'],
      [OWNER, 'created'],
    ]);
    expect(read(HOOKS)).toEqual(expected);
    expect(Object.keys(read(OWNER) as object)).toEqual(['PreToolUse']);
  });

  it('keeps the keys the user has beside the old wrapper', async () => {
    const user = { Stop: [{ hooks: [run('user')] }], hooksDisabled: true };
    await lockHooksFile(put(HOOKS, { ...user, ...oldFile }));
    await generate(current);
    expect(read(HOOKS)).toEqual({ ...user, ...expected });
  });

  it('removes the old hooks when canonical has none any more', async () => {
    await lockHooksFile(put(HOOKS, oldFile));
    expect((await generate(null)).map(({ path }) => path)).toEqual([HOOKS]);
    expect(read(HOOKS)).toEqual({});
    expect(await generate(null)).toEqual([]);
  });

  it('does not touch an old wrapper the user edited', async () => {
    await lockHooksFile(JSON.stringify(oldFile, null, 2));
    const edited = put(HOOKS, { hooks: { ...oldFile.hooks, Stop: [{ hooks: [run('mine')] }] } });
    const results = await generate(current);
    expect(results).toEqual([
      {
        target: 'factory-droid',
        path: HOOKS,
        content: edited,
        status: 'skipped',
        skipReason:
          'Factory hooks.json or its ownership record is not valid or has comments, or an older hooks file needs manual migration.',
      },
    ]);
    expect(await generate(null)).toEqual([]);
    expect(readFileSync(join(root, HOOKS), 'utf8')).toBe(edited);
  });
});

describe('Factory hooks: canonical hooks that are not written', () => {
  const hidden = (event: string): string =>
    `Factory settings.json has its own hooks for ${event}, and hooks.json would replace them, so canonical hooks for ${event} are not written. Move them to .factory/hooks.json or .agentsmesh/hooks.yaml, then generate again.`;
  const report = (results: GenerateResult[]): unknown[] =>
    results.map(({ path, status, notices, skipReason }) => [path, status, notices ?? skipReason]);
  const canonicalHooks: Hooks = {
    PreToolUse: [{ matcher: '*', command: 'guard' }],
    Stop: [{ matcher: '*', command: 'done' }],
  };
  const userSettings = { hooks: { PreToolUse: [{ hooks: [run('mine')] }] } };

  it('reports events not written because settings.json defines them', async () => {
    const settings = put(SETTINGS, userSettings);
    const results = await generate(canonicalHooks);
    expect(report(results)).toEqual([
      [HOOKS, 'created', undefined],
      [OWNER, 'created', undefined],
      [SETTINGS, 'skipped', hidden('PreToolUse')],
    ]);
    expect(read(HOOKS)).toEqual({ Stop: [{ matcher: '*', hooks: [run('done')] }] });
    expect(readFileSync(join(root, SETTINGS), 'utf8')).toBe(settings);
  });

  it('still reports when settings.json defines every canonical event', async () => {
    put(SETTINGS, userSettings);
    const only = { PreToolUse: canonicalHooks.PreToolUse };
    const settings = readFileSync(join(root, SETTINGS), 'utf8');
    const extras = await emitFactoryNativeHooks(
      canonical(only),
      root,
      'project',
      new Set(['hooks']),
    );
    const results: GenerateResult[] = [];
    await emitScopeExtras(results, 'factory-droid', extras, root);

    expect(results).toEqual([
      {
        target: 'factory-droid',
        path: SETTINGS,
        content: settings,
        status: 'skipped',
        skipReason: hidden('PreToolUse'),
      },
    ]);
  });

  it('gives an event back to settings.json when the user defines it there later', async () => {
    await generate(canonicalHooks);
    put(SETTINGS, userSettings);
    expect(report(await generate(canonicalHooks))).toEqual([
      [HOOKS, 'updated', undefined],
      [OWNER, 'updated', undefined],
      [SETTINGS, 'skipped', hidden('PreToolUse')],
    ]);
    expect(read(HOOKS)).toEqual({ Stop: [{ matcher: '*', hooks: [run('done')] }] });
  });

  it('writes an event that settings.json only lists as empty', async () => {
    put(SETTINGS, { hooks: { Stop: [] } });
    const [file] = await generate({ Stop: canonicalHooks.Stop });
    expect(file!.notices).toBeUndefined();
    expect(read(HOOKS)).toEqual({ Stop: [{ matcher: '*', hooks: [run('done')] }] });
  });

  it('reports a canonical hook the user runs only for some commands', async () => {
    const native = { PreToolUse: [{ commandRegex: '^git ', hooks: [run('guard')] }] };
    put(HOOKS, native);
    const results = await generate({ PreToolUse: canonicalHooks.PreToolUse });
    expect(results.map(({ path, notices }) => [path, notices])).toEqual([
      [
        HOOKS,
        [
          'Factory hooks.json limits a canonical PreToolUse hook with commandRegex; it is not written a second time',
        ],
      ],
    ]);
    expect(read(HOOKS)).toEqual(native);
  });

  it('reports a canonical hook settings.json runs only for some commands', async () => {
    const group = { commandRegex: '^git ', hooks: [run('guard')] };
    put(SETTINGS, { hooks: { PreToolUse: [group] } });
    expect(report(await generate({ PreToolUse: canonicalHooks.PreToolUse }))).toEqual([
      [
        SETTINGS,
        'unchanged',
        [
          'Factory settings.json limits a canonical PreToolUse hook with commandRegex; it is not written a second time',
        ],
      ],
    ]);
  });

  it('says nothing when settings.json runs every canonical hook of its event', async () => {
    put(SETTINGS, { hooks: { PreToolUse: [{ hooks: [run('guard'), run('mine')] }] } });
    expect(await generate({ PreToolUse: canonicalHooks.PreToolUse })).toEqual([]);
  });

  it.each([
    ['is a flat entry', run('guard')],
    ['has no type', { hooks: [{ command: 'guard' }] }],
    ['has args, which Factory ignores outside plugins', { hooks: [run('guard', { args: [] })] }],
  ])('skips a hook when its copy in settings.json %s', async (_label, group) => {
    put(SETTINGS, { hooks: { PreToolUse: [group] } });
    expect(report(await generate({ PreToolUse: canonicalHooks.PreToolUse }))).toEqual([
      [SETTINGS, 'skipped', hidden('PreToolUse')],
    ]);
  });

  it.each([
    ['is a flat entry', run('guard')],
    ['has no type', { matcher: '*', hooks: [{ command: 'guard' }] }],
    ['has args, which Factory ignores outside plugins', { hooks: [run('guard', { args: [] })] }],
  ])('writes a hook when its copy in hooks.json %s', async (_label, group) => {
    put(HOOKS, { PreToolUse: [group] });
    const [file] = await generate({ PreToolUse: canonicalHooks.PreToolUse });
    expect(file!.notices).toBeUndefined();
    expect(read(HOOKS)).toEqual({
      PreToolUse: [group, { matcher: '*', hooks: [run('guard')] }],
    });
  });

  it('does not repeat a hook where Factory ignores the matcher or the commandRegex', async () => {
    const native = { Stop: [{ matcher: 'Execute', commandRegex: '^git', hooks: [run('done')] }] };
    put(HOOKS, native);
    const [file, ...others] = await generate({ Stop: canonicalHooks.Stop });
    expect([file!.status, file!.notices, others]).toEqual(['unchanged', undefined, []]);
  });

  it('gives back the empty list that clears an event of settings.json', async () => {
    put(SETTINGS, userSettings);
    const cleared = { PreToolUse: [] };
    put(HOOKS, cleared);
    const only = { PreToolUse: canonicalHooks.PreToolUse };
    const guard = { PreToolUse: [{ matcher: '*', hooks: [run('guard')] }] };
    for (const status of ['updated', 'unchanged', 'unchanged']) {
      expect((await generate(only)).map((result) => result.status)).toEqual([
        status,
        status === 'updated' ? 'created' : 'unchanged',
      ]);
      expect(read(HOOKS)).toEqual(guard);
    }
    await generate(null);
    expect(read(HOOKS)).toEqual(cleared);
  });

  it('reports an event of the hooks file it cannot read', async () => {
    put(HOOKS, { Stop: 'broken' });
    const results = await generate({ Stop: canonicalHooks.Stop });
    expect(report(results)).toEqual([
      [HOOKS, 'unchanged', undefined],
      [
        HOOKS,
        'skipped',
        'Factory hooks.json has a value that is not a list for Stop, so canonical hooks for Stop are not written. Make it a list or remove it, then generate again.',
      ],
    ]);
    expect(read(HOOKS)).toEqual({ Stop: 'broken' });
  });
});

describe('Factory hooks: nothing to generate', () => {
  const guard: Hooks = { PreToolUse: [{ matcher: '*', command: 'guard' }] };

  it.each([[[]], [['hooks']]])(
    'keeps an unreadable ownership file with features %j',
    async (on) => {
      await generate(guard);
      const before = readFileSync(join(root, HOOKS), 'utf8');
      put(OWNER, '{ broken');
      const results = await generate(on.length ? null : guard, on);
      expect(results.map(({ path, status }) => [path, status])).toEqual([
        [HOOKS, 'skipped'],
        [OWNER, 'unchanged'],
      ]);
      expect(readFileSync(join(root, HOOKS), 'utf8')).toBe(before);
    },
  );

  it('does not create a hooks file the user deleted', async () => {
    await generate(guard);
    rmSync(join(root, HOOKS));
    expect(await generate(null)).toEqual([]);
    expect(existsSync(join(root, HOOKS))).toBe(false);
  });
});
