import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { AB_HOOKS } from '../../../../src/core/canonical-paths.js';
import type { ImportResult } from '../../../../src/core/types.js';
import { importTraeNativeHooks } from '../../../../src/targets/trae/hooks-import.js';
import {
  TRAE_HOOKS_FILE,
  TRAE_LEGACY_GLOBAL_HOOKS_FILE,
} from '../../../../src/targets/trae/constants.js';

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

describe('TRAE hook import', () => {
  it('imports only representable actions from the legacy global path', async () => {
    await put(TRAE_LEGACY_GLOBAL_HOOKS_FILE, {
      hooks: {
        NotAnEvent: [nested],
        Stop: 'invalid event body',
        SessionStart: [
          { matcher: 'Read', hooks: [{ type: 'command', command: 'echo scoped' }] },
          { type: 'command', command: 'echo old session' },
        ],
        PreToolUse: [
          null,
          { matcher: 3, hooks: nested.hooks },
          { enabled: false, hooks: nested.hooks },
          { disabled: true, hooks: nested.hooks },
          { loop_limit: 2, hooks: nested.hooks },
          {
            matcher: 'Read',
            hooks: [
              { type: 'command', command: 'echo disabled', enabled: false },
              { type: 'command', command: 'echo disabled too', disabled: true },
              { type: 'prompt', prompt: 'unsupported' },
              ...nested.hooks,
            ],
          },
        ],
      },
    });
    const project: ImportResult[] = [];
    await importTraeNativeHooks(root, project, 'project');
    expect(project).toEqual([]);
    const global: ImportResult[] = [];
    await importTraeNativeHooks(root, global, 'global');
    expect(global).toEqual([
      {
        fromPath: join(root, TRAE_LEGACY_GLOBAL_HOOKS_FILE),
        fromTool: 'trae',
        toPath: AB_HOOKS,
        feature: 'hooks',
      },
    ]);
    expect(parseYaml(await readFile(join(root, AB_HOOKS), 'utf8'))).toEqual({
      SessionStart: [{ matcher: '*', type: 'command', command: 'echo old session' }],
      PreToolUse: [{ matcher: 'Read', ...nested.hooks[0] }],
    });
  });

  it('imports a handler without a type as a command, like TRAE runs it', async () => {
    await put(TRAE_HOOKS_FILE, {
      version: 1,
      hooks: { PreToolUse: [{ matcher: 'Read', hooks: [{ command: 'echo untyped' }] }] },
    });
    await importTraeNativeHooks(root, [], 'project');
    expect(parseYaml(await readFile(join(root, AB_HOOKS), 'utf8'))).toEqual({
      PreToolUse: [{ matcher: 'Read', type: 'command', command: 'echo untyped' }],
    });
  });

  it.each([
    { enabled: false, hooks: { PreToolUse: [nested] } },
    { version: 2, hooks: { PreToolUse: [nested] } },
    { version: 1, hooks: [] },
    { version: 1, hooks: { PreToolUse: [false, { hooks: [{ type: 'command', command: 3 }] }] } },
  ])('does not overwrite canonical hooks on invalid or disabled import: %j', async (document) => {
    await put(AB_HOOKS, '# prior canonical hooks\n');
    await put(TRAE_HOOKS_FILE, document);
    const result: ImportResult[] = [];
    await importTraeNativeHooks(root, result, 'project');
    expect(result).toEqual([]);
    expect(await readFile(join(root, AB_HOOKS), 'utf8')).toBe('# prior canonical hooks\n');
  });
});
