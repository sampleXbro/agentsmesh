import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CanonicalFiles } from '../../../../src/core/types.js';
import {
  TRAE_HOOK_OWNERSHIP,
  emitTraeNativeHooks,
  generateTraeHooks,
} from '../../../../src/targets/trae/hooks.js';
import { TRAE_HOOKS_FILE } from '../../../../src/targets/trae/constants.js';

const enabled = new Set(['hooks']);
const disabled = new Set<string>();
const canonical: CanonicalFiles = {
  rules: [],
  commands: [],
  agents: [],
  skills: [],
  ignore: [],
  permissions: null,
  mcp: null,
  hooks: { PreToolUse: [{ matcher: 'Read', command: 'echo generated', timeout: 5 }] },
};

const nested = {
  matcher: 'Read',
  hooks: [{ type: 'command', command: 'echo generated', timeout: 5 }],
};

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'am-trae-hooks-'));
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

async function put(path: string, value: unknown): Promise<void> {
  const full = join(root, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, typeof value === 'string' ? value : JSON.stringify(value));
}

describe('TRAE native hook files', () => {
  it('only emits supported shell actions and never broadens unsupported matchers', () => {
    const [file] = generateTraeHooks({
      ...canonical,
      hooks: {
        ...canonical.hooks,
        Notification: [
          { matcher: '', command: 'echo notification', timeout: 0 },
          { matcher: '*', type: 'prompt', command: 'do not execute' },
          { matcher: '*', command: '   ' },
        ],
        Stop: [
          { matcher: 'Write', command: 'echo wrong matcher' },
          { matcher: '*', command: 'echo stopped' },
        ],
        SessionStart: undefined,
        UnknownEvent: [{ matcher: '*', command: 'echo unknown' }],
      },
    });
    expect(JSON.parse(file!.content)).toEqual({
      version: 1,
      hooks: {
        PreToolUse: [nested],
        Notification: [{ hooks: [{ type: 'command', command: 'echo notification' }] }],
        Stop: [{ hooks: [{ type: 'command', command: 'echo stopped' }] }],
      },
    });
  });

  it('migrates only the exact old flat group, keeping user groups and root settings', async () => {
    const user = {
      matcher: 'Write',
      loop_limit: 2,
      hooks: [{ type: 'command', command: 'echo user' }],
    };
    await put(TRAE_HOOKS_FILE, {
      hooks: {
        PreToolUse: [
          { matcher: 'Read', type: 'command', command: 'echo generated', timeout: 5 },
          user,
        ],
        Stop: [],
        UnknownEvent: [{ type: 'command', command: 'echo do not move' }],
      },
      editorOption: true,
    });
    const output = await emitTraeNativeHooks(canonical, root, enabled);
    expect(output.map((file) => file.path)).toEqual([TRAE_HOOKS_FILE, TRAE_HOOK_OWNERSHIP]);
    expect(JSON.parse(output[0]!.content)).toEqual({
      version: 1,
      hooks: {
        PreToolUse: [user, nested],
        Stop: [],
        UnknownEvent: [{ type: 'command', command: 'echo do not move' }],
      },
      editorOption: true,
    });
    for (const file of output) await put(file.path, file.content);
    const revoked = await emitTraeNativeHooks(canonical, root, disabled);
    expect(JSON.parse(revoked[0]!.content).hooks.PreToolUse).toEqual([user]);
    expect(JSON.parse(revoked[1]!.content)).toEqual({});
  });

  it.each([
    ['invalid JSON', '{'],
    ['non-object document', '[]'],
    ['future document', JSON.stringify({ version: 2 })],
    ['non-object hook collection', JSON.stringify({ hooks: [] })],
    [
      'different flat rule',
      JSON.stringify({ hooks: { Stop: [{ command: 'echo old', type: 'command' }] } }),
    ],
    [
      'flat rule with metadata',
      JSON.stringify({
        hooks: { Stop: [{ command: 'echo old', type: 'command', enabled: false }] },
      }),
    ],
  ])('does not replace a %s', async (_title, original) => {
    await put(TRAE_HOOKS_FILE, original);
    const output = await emitTraeNativeHooks(canonical, root, enabled);
    expect(output).toHaveLength(1);
    expect(output[0]).toMatchObject({
      status: 'skipped',
      path: TRAE_HOOKS_FILE,
      content: original,
    });
    expect(await readFile(join(root, TRAE_HOOKS_FILE), 'utf8')).toBe(original);
  });

  it('skips reconstruction if the ownership sidecar is malformed', async () => {
    await put(TRAE_HOOK_OWNERSHIP, '{');
    const [output] = await emitTraeNativeHooks(canonical, root, enabled);
    expect(output).toMatchObject({ status: 'skipped', content: '' });
  });

  it('does not enroll an identical pre-existing user hook', async () => {
    await put(TRAE_HOOKS_FILE, { version: 1, hooks: { PreToolUse: [nested] } });
    const output = await emitTraeNativeHooks(canonical, root, enabled);
    expect(output).toHaveLength(1);
    expect(JSON.parse(output[0]!.content).hooks.PreToolUse).toEqual([nested]);
    expect(await emitTraeNativeHooks(canonical, root, disabled)).toEqual([]);
  });

  it('keeps the ownership record when the hooks file cannot be merged', async () => {
    await put(TRAE_HOOKS_FILE, { version: 99, hooks: {} });
    await put(TRAE_HOOK_OWNERSHIP, { PreToolUse: ['abc'] });
    const results = await emitTraeNativeHooks(canonical, root, enabled);
    expect(results.map(({ path, status }) => [path, status])).toEqual([
      [TRAE_HOOKS_FILE, 'skipped'],
      [TRAE_HOOK_OWNERSHIP, 'unchanged'],
    ]);
    expect(results[1]!.content).toBe('{"PreToolUse":["abc"]}');
  });
});
