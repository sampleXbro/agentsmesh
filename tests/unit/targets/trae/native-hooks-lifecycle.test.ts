import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { buildOutputChecksums } from '../../../../src/config/core/lock-outputs.js';
import { writeLock } from '../../../../src/config/core/lock.js';
import { generateScopeExtras } from '../../../../src/core/generate/scope-extras.js';
import type { CanonicalFiles, GenerateResult, Hooks } from '../../../../src/core/types.js';
import { importTraeNativeHooks } from '../../../../src/targets/trae/hooks-import.js';

const HOOKS = '.trae/hooks.json';
const OWNER = '.trae/.agentsmesh-hook-ownership.json';
const CN_HOOKS = '.trae-cn/hooks.json';

let root = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-trae-lifecycle-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(path: string, data: unknown): string {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  return text;
}

function read(path: string): unknown {
  return JSON.parse(readFileSync(join(root, path), 'utf8'));
}

/** One generate run through the shared merge step; its results are on disk afterwards. */
async function generate(
  hooks: Hooks | null,
  scope: 'project' | 'global' = 'project',
  features: readonly string[] = ['hooks'],
): Promise<GenerateResult[]> {
  const canonical: CanonicalFiles = {
    rules: [],
    commands: [],
    agents: [],
    skills: [],
    ignore: [],
    permissions: null,
    mcp: null,
    hooks,
  };
  const results: GenerateResult[] = [];
  await generateScopeExtras(results, ['trae'], canonical, root, scope, new Set(features));
  for (const { path, content, status } of results) if (status !== 'skipped') put(path, content);
  return results;
}

/** A lock that says the last run wrote `outputs`. */
async function lock(outputs: Record<string, string>): Promise<void> {
  mkdirSync(join(root, '.agentsmesh'), { recursive: true });
  await writeLock(join(root, '.agentsmesh'), {
    generatedAt: '',
    generatedBy: '',
    libVersion: '0.44.0',
    checksums: {},
    extends: {},
    packs: {},
    outputs: buildOutputChecksums(
      Object.entries(outputs).map(([path, content]) => ({
        target: 'trae',
        path,
        content,
        status: 'created',
      })),
    ),
  });
}

const run = (command: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'command',
  command,
  ...extra,
});
/** How versions up to 0.44 wrote one hook. */
const flat = (matcher: string, command: string, extra = {}): Record<string, unknown> => ({
  matcher,
  type: 'command',
  command,
  ...extra,
});
const canonicalHooks: Hooks = { PreToolUse: [{ matcher: 'Read', command: 'new', timeout: 5 }] };
const native = { matcher: 'Read', hooks: [run('new', { timeout: 5 })] };

describe('TRAE hooks: import, then generate', () => {
  it.each([
    ['a matcherless group', { PreToolUse: [{ hooks: [run('a')] }] }],
    ['a group of an event without matchers', { Stop: [{ hooks: [run('a')] }] }],
    [
      'a multi-handler group',
      { PostToolUse: [{ matcher: 'Write', hooks: [run('a'), run('b', { timeout: 9 })] }] },
    ],
    ['a fractional timeout', { Stop: [{ hooks: [run('a', { timeout: 1.5 })] }] }],
    ['a null matcher', { PreToolUse: [{ matcher: null, hooks: [run('a')] }] }],
    ['a handler without a type', { PreToolUse: [{ matcher: 'Read', hooks: [{ command: 'a' }] }] }],
    ['a command with spaces around it', { Stop: [{ hooks: [run(' a ')] }] }],
  ])('leaves %s of the user alone, twice', async (_label, hooks) => {
    const before = put(HOOKS, { version: 1, hooks });
    for (const _cycle of [1, 2]) {
      await importTraeNativeHooks(root, [], 'project');
      const yaml = readFileSync(join(root, '.agentsmesh/hooks.yaml'), 'utf8');
      expect(await generate(parse(yaml) as Hooks)).toEqual([
        {
          target: 'trae',
          path: HOOKS,
          content: before,
          currentContent: before,
          status: 'unchanged',
          isCleanup: true,
        },
      ]);
      expect(readFileSync(join(root, HOOKS), 'utf8')).toBe(before);
      expect(existsSync(join(root, OWNER))).toBe(false);
    }
  });
});

describe('TRAE hooks: flat entries', () => {
  it('keeps an unknown user flat entry and still writes generated groups', async () => {
    const user = [flat('Read', 'mine'), { ...flat('Read', 'new', { timeout: 5 }), note: 'mine' }];
    put(HOOKS, { version: 1, hooks: { PreToolUse: user, Stop: [{ command: 'untyped' }] } });
    const results = await generate(canonicalHooks);
    expect(results.map(({ path, status }) => [path, status])).toEqual([
      [HOOKS, 'updated'],
      [OWNER, 'created'],
    ]);
    const expected = {
      version: 1,
      hooks: { PreToolUse: [...user, native], Stop: [{ command: 'untyped' }] },
    };
    expect(read(HOOKS)).toEqual(expected);
    const again = await generate(canonicalHooks);
    expect(again.map(({ status }) => status)).toEqual(['unchanged', 'unchanged']);
    await generate(null);
    expect(read(HOOKS)).toEqual({ ...expected, hooks: { ...expected.hooks, PreToolUse: user } });
  });

  it('reports an event it cannot read instead of dropping its hooks silently', async () => {
    put(HOOKS, { version: 1, hooks: { PreToolUse: 'broken' } });
    const results = await generate(canonicalHooks);
    expect(results.map(({ path, status, skipReason }) => [path, status, skipReason])).toEqual([
      [HOOKS, 'unchanged', undefined],
      [
        HOOKS,
        'skipped',
        'TRAE hooks.json has a value that is not a list for PreToolUse, so canonical hooks for PreToolUse are not written. Make it a list or remove it, then generate again.',
      ],
    ]);
    expect(read(HOOKS)).toEqual({ version: 1, hooks: { PreToolUse: 'broken' } });
  });
});

describe('TRAE hooks: copies of a canonical hook in the file of the user', () => {
  const limited =
    'TRAE hooks.json has a canonical PreToolUse hook that is turned off or has a loop_limit; it is not written a second time';

  it.each([
    ['a disabled group', { ...native, enabled: false }],
    ['a group with disabled: true', { ...native, disabled: true }],
    ['a disabled handler', { ...native, hooks: [{ ...native.hooks[0], enabled: false }] }],
    [
      'a handler with disabled: true',
      { ...native, hooks: [{ ...native.hooks[0], disabled: true }] },
    ],
    ['a loop limit', { ...native, loop_limit: 1 }],
  ])('are reported and not repeated for %s', async (_label, group) => {
    put(HOOKS, { version: 1, hooks: { PreToolUse: [group] } });
    for (const _run of [1, 2]) {
      const results = await generate(canonicalHooks);
      expect(results.map(({ path, notices }) => [path, notices])).toEqual([[HOOKS, [limited]]]);
      expect(read(HOOKS)).toEqual({ version: 1, hooks: { PreToolUse: [group] } });
    }
  });

  it('count without the matcher where TRAE ignores it', async () => {
    const before = put(HOOKS, {
      version: 1,
      hooks: { Stop: [{ matcher: 'Read', hooks: [run('done')] }] },
    });
    const [file, ...others] = await generate({ Stop: [{ matcher: '*', command: 'done' }] });
    expect([file!.content, file!.notices, others]).toEqual([before, undefined, []]);
  });
});

describe('TRAE hooks: what the user had comes back', () => {
  it('also an empty event list', async () => {
    const before = { version: 1, hooks: { PreToolUse: [], Stop: [] } };
    put(HOOKS, before);
    for (const status of ['updated', 'unchanged', 'unchanged']) {
      expect((await generate(canonicalHooks))[0]!.status).toBe(status);
      expect(read(HOOKS)).toEqual({ version: 1, hooks: { PreToolUse: [native], Stop: [] } });
    }
    expect((await generate(null)).map(({ path }) => path)).toEqual([HOOKS]);
    expect(read(HOOKS)).toEqual(before);
  });

  it('keeps the order of flat entries and groups', async () => {
    const mine = { matcher: 'Write', hooks: [run('mine')] };
    const rows = [mine, flat('Read', 'flat'), mine];
    put(HOOKS, { version: 1, hooks: { PreToolUse: rows } });
    await generate(canonicalHooks);
    expect(read(HOOKS)).toEqual({ version: 1, hooks: { PreToolUse: [...rows, native] } });
  });

  it.each([[[]], [['hooks']]])('keeps an unreadable record with features %j', async (features) => {
    await generate(canonicalHooks);
    const before = readFileSync(join(root, HOOKS), 'utf8');
    put(OWNER, '{ broken');
    const results = await generate(features.length ? null : canonicalHooks, 'project', features);
    expect(results.map(({ path, status }) => [path, status])).toEqual([
      [HOOKS, 'skipped'],
      [OWNER, 'unchanged'],
    ]);
    expect(readFileSync(join(root, HOOKS), 'utf8')).toBe(before);
  });

  it('does not create a hooks file the user deleted', async () => {
    await generate(canonicalHooks);
    rmSync(join(root, HOOKS));
    expect(await generate(null)).toEqual([]);
  });
});

describe('TRAE hooks: a project file written by versions up to 0.44', () => {
  const oldFile = {
    version: 1,
    hooks: {
      PreToolUse: [flat('Read', 'old command'), flat('Bash', 'gone')],
      Stop: [flat('Write', 'matcher TRAE ignores', { timeout: 1.5 })],
      SubagentStop: [flat('*', 'no TRAE event')],
    },
  };

  it('replaces every old entry when nobody edited the file', async () => {
    await lock({ [HOOKS]: put(HOOKS, { theme: 'user', ...oldFile }) });
    await generate(canonicalHooks);
    expect(read(HOOKS)).toEqual({ theme: 'user', version: 1, hooks: { PreToolUse: [native] } });
  });

  it('removes the old entries when canonical has no hooks any more', async () => {
    await lock({ [HOOKS]: put(HOOKS, oldFile) });
    expect((await generate(null)).map(({ path }) => path)).toEqual([HOOKS]);
    expect(read(HOOKS)).toEqual({ version: 1, hooks: {} });
    expect(await generate(null)).toEqual([]);
  });

  it('keeps the old entries of an edited file', async () => {
    await lock({ [HOOKS]: JSON.stringify(oldFile) });
    put(HOOKS, oldFile);
    await generate(canonicalHooks);
    expect(read(HOOKS)).toEqual({
      version: 1,
      hooks: { ...oldFile.hooks, PreToolUse: [...oldFile.hooks.PreToolUse, native] },
    });
  });

  it('keeps a user flat entry that this version recorded in the lock', async () => {
    const mine = put(HOOKS, { version: 1, hooks: { PreToolUse: [flat('Read', 'mine')] } });
    // A filtered run keeps both records after the ownership file is gone.
    await lock({ [HOOKS]: mine, [OWNER]: '{}' });
    expect(await generate(null)).toEqual([]);
    await generate(canonicalHooks);
    expect(read(HOOKS)).toEqual({
      version: 1,
      hooks: { PreToolUse: [flat('Read', 'mine'), native] },
    });
  });
});

describe('TRAE global hooks: the file versions up to 0.44 wrote for the CN edition', () => {
  const oldFile = {
    version: 1,
    hooks: { PreToolUse: [flat('Read', 'old')], Stop: [flat('*', 's')] },
  };
  const moved =
    'The global hooks an older agentsmesh version wrote here were removed; agentsmesh now writes ~/.trae/hooks.json, which the CN edition of TRAE does not read';
  const edited =
    'An older agentsmesh version wrote hooks to ~/.trae-cn/hooks.json and the file was edited since, so it is left as it is; remove the old hooks there yourself';

  it('empties an untouched file and keeps the other keys', async () => {
    await lock({ [CN_HOOKS]: put(CN_HOOKS, { theme: 'user', ...oldFile }) });
    const results = await generate(canonicalHooks, 'global');
    expect(results.map(({ path, status, notices }) => [path, status, notices])).toEqual([
      [HOOKS, 'created', undefined],
      [OWNER, 'created', undefined],
      [CN_HOOKS, 'updated', [moved]],
    ]);
    expect(read(CN_HOOKS)).toEqual({ theme: 'user', version: 1, hooks: {} });
    expect((await generate(canonicalHooks, 'global')).map(({ path }) => path)).toEqual([
      HOOKS,
      OWNER,
    ]);
  });

  it('empties it when canonical has no hooks any more', async () => {
    await lock({ [CN_HOOKS]: put(CN_HOOKS, oldFile) });
    expect((await generate(null, 'global')).map(({ path }) => path)).toEqual([CN_HOOKS]);
    expect(read(CN_HOOKS)).toEqual({ version: 1, hooks: {} });
  });

  it('keeps the old hooks while the new file cannot be written', async () => {
    const text = put(CN_HOOKS, oldFile);
    await lock({ [CN_HOOKS]: text });
    put(HOOKS, '{ broken');
    const results = await generate(canonicalHooks, 'global');
    expect(results.map(({ path, status, notices }) => [path, status, notices])).toEqual([
      [HOOKS, 'skipped', undefined],
      [CN_HOOKS, 'unchanged', undefined],
    ]);
    expect(readFileSync(join(root, CN_HOOKS), 'utf8')).toBe(text);
    rmSync(join(root, HOOKS));
    await generate(canonicalHooks, 'global');
    expect(read(CN_HOOKS)).toEqual({ version: 1, hooks: {} });
  });

  it('leaves an edited file alone and says so', async () => {
    await lock({ [CN_HOOKS]: JSON.stringify(oldFile) });
    const text = put(CN_HOOKS, oldFile);
    const results = await generate(canonicalHooks, 'global');
    expect(results.map(({ path, notices }) => [path, notices])).toEqual([
      [HOOKS, [edited]],
      [OWNER, undefined],
    ]);
    expect(readFileSync(join(root, CN_HOOKS), 'utf8')).toBe(text);
  });

  it('never touches a file agentsmesh did not write, nor any at project scope', async () => {
    const text = put(CN_HOOKS, oldFile);
    const quiet = [
      [HOOKS, undefined],
      [OWNER, undefined],
    ];
    const own = await generate(canonicalHooks, 'global');
    expect(own.map(({ path, notices }) => [path, notices])).toEqual(quiet);
    await lock({ [CN_HOOKS]: text });
    const project = await generate(canonicalHooks, 'project');
    expect(project.map(({ path, notices }) => [path, notices])).toEqual(quiet);
    expect(readFileSync(join(root, CN_HOOKS), 'utf8')).toBe(text);
  });
});
