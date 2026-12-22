/** Antigravity `hooks.json` through whole runs: import, generate, upgrade and revocation. */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { useTempProject } from '../../../helpers/temp-project.js';
import { buildOutputChecksums } from '../../../../src/config/core/lock-outputs.js';
import { writeLock } from '../../../../src/config/core/lock.js';
import type { ValidatedConfig } from '../../../../src/config/core/schema.js';
import { generate } from '../../../../src/core/generate/engine.js';
import type { CanonicalFiles, GenerateResult, Hooks } from '../../../../src/core/types.js';
import {
  ANTIGRAVITY_GLOBAL_HOOKS_FILE,
  ANTIGRAVITY_HOOKS_FILE,
} from '../../../../src/targets/antigravity/constants.js';
import { importAntigravityHooks } from '../../../../src/targets/antigravity/hooks-import.js';

type Json = Record<string, unknown>;
type Scope = 'project' | 'global';

const project = useTempProject('am-antigravity-hooks-');
const GROUP = 'agentsmesh-generated';
const FILES = { project: ANTIGRAVITY_HOOKS_FILE, global: ANTIGRAVITY_GLOBAL_HOOKS_FILE };
const command = (text: string): Json => ({ type: 'command', command: text });

async function run(
  hooks: Hooks | null,
  { scope = 'project', features = ['hooks'] }: { scope?: Scope; features?: string[] } = {},
): Promise<GenerateResult[]> {
  const canonical: CanonicalFiles = {
    rules: [],
    commands: [],
    agents: [],
    skills: [],
    mcp: null,
    permissions: null,
    ignore: [],
    hooks,
  };
  const config: ValidatedConfig = {
    version: 1,
    targets: ['antigravity'],
    features: features as ValidatedConfig['features'],
    extends: [],
    overrides: {},
    collaboration: { strategy: 'merge', lock_features: [] },
    plugins: [],
    pluginTargets: [],
  };
  const results = await generate({ config, canonical, projectRoot: project.root(), scope });
  for (const result of results) {
    if (result.status !== 'skipped') project.write(result.path, result.content);
  }
  return results;
}

async function importHooks(scope: Scope = 'project'): Promise<Hooks> {
  await importAntigravityHooks(project.root(), scope, []);
  return parse(project.read('.agentsmesh/hooks.yaml')) as Hooks;
}

const readJson = (path: string = ANTIGRAVITY_HOOKS_FILE): Json =>
  JSON.parse(project.read(path)) as Json;

describe('Antigravity hooks a user group already runs', () => {
  it.each(['project', 'global'] as const)(
    'are not written again into agentsmesh-generated in %s scope',
    async (scope) => {
      const user = JSON.stringify({
        mine: {
          PreToolUse: [
            { matcher: 'run_command', hooks: [command('echo a'), command('echo b')] },
            { hooks: [command('echo c')] },
          ],
          SessionStart: [{ ...command('echo start'), timeout: 1.5 }],
        },
      });
      project.write(FILES[scope], user);
      const imported = await importHooks(scope);
      for (let cycle = 0; cycle < 2; cycle += 1) {
        await run(cycle === 0 ? imported : await importHooks(scope), { scope });
        expect(project.read(FILES[scope])).toBe(user);
      }
      expect(await importHooks(scope)).toEqual(imported);
    },
  );

  it('stay out while a new handler beside them is written', async () => {
    const mine = { PreToolUse: [{ matcher: 'run_command', hooks: [command('echo a')] }] };
    project.write(ANTIGRAVITY_HOOKS_FILE, JSON.stringify({ mine }));
    await run({
      PreToolUse: [
        { matcher: 'Bash', command: 'echo a' },
        { matcher: 'Bash', command: 'echo new' },
      ],
      Stop: [{ matcher: '*', command: 'echo stop' }],
    });
    expect(readJson()).toEqual({
      mine,
      [GROUP]: {
        PreToolUse: [{ matcher: 'run_command', hooks: [command('echo new')] }],
        Stop: [command('echo stop')],
      },
    });
  });

  it('are still written when the user group is switched off', async () => {
    const mine = { enabled: false, Stop: [command('echo stop')] };
    project.write(ANTIGRAVITY_HOOKS_FILE, JSON.stringify({ mine }));
    await run({ Stop: [{ matcher: '*', command: 'echo stop' }] });
    expect(readJson()).toEqual({ mine, [GROUP]: { Stop: [command('echo stop')] } });
  });
});

describe('copies of a canonical hook in a user group', () => {
  const hooks: Hooks = { PreToolUse: [{ matcher: 'Bash', command: 'echo a' }] };
  const written = { PreToolUse: [{ matcher: 'run_command', hooks: [command('echo a')] }] };

  it.each([
    ['holds no hooks list', { PreToolUse: [{ matcher: 'run_command', ...command('echo a') }] }],
    [
      'is no command',
      { PreToolUse: [{ matcher: 'run_command', hooks: [{ ...command('echo a'), type: 'x' }] }] },
    ],
  ])('are written again when the copy %s and so never runs', async (_label, mine) => {
    project.write(ANTIGRAVITY_HOOKS_FILE, JSON.stringify({ mine }));
    await run(hooks);
    expect(readJson()).toEqual({ mine, [GROUP]: written });
  });

  it('are found without a type or with spaces around the command, after an import too', async () => {
    const mine = {
      PreToolUse: [{ matcher: 'run_command', hooks: [{ command: ' echo a ' }] }],
      Stop: [{ command: 'echo stop' }],
    };
    const text = JSON.stringify({ mine });
    project.write(ANTIGRAVITY_HOOKS_FILE, text);
    const imported = await importHooks();
    expect(imported).toEqual({
      PreToolUse: [{ matcher: 'Bash', type: 'command', command: ' echo a ' }],
      Stop: [{ matcher: '*', type: 'command', command: 'echo stop' }],
    });
    await run({ ...hooks, Stop: imported.Stop! });
    expect(project.read(ANTIGRAVITY_HOOKS_FILE)).toBe(text);
  });

  it.each(['project', 'global'] as const)(
    'are reported when the user switched the generated group off in %s scope',
    async (scope) => {
      const off = { [GROUP]: { ...written, enabled: false } };
      project.write(FILES[scope], JSON.stringify(off));
      const results = await run(hooks, { scope });
      expect(results.map(({ path, notices }) => [path, notices])).toEqual([
        [
          FILES[scope],
          [
            `Antigravity ${FILES[scope]} has the agentsmesh-generated group switched off, so canonical hooks do not run`,
          ],
        ],
      ]);
      expect(readJson(FILES[scope])).toEqual(off);
    },
  );
});

describe('Antigravity hooks.json that cannot be merged', () => {
  it.each([
    ['project', '{ broken'],
    ['global', '[]'],
  ] as const)('is skipped with a reason in %s scope', async (scope, content) => {
    project.write(FILES[scope], content);
    expect(await run({ Stop: [{ matcher: '*', command: 'echo stop' }] }, { scope })).toEqual([
      {
        target: 'antigravity',
        path: FILES[scope],
        content,
        status: 'skipped',
        skipReason: `Antigravity ${FILES[scope]} is not a JSON object. Fix it, then generate again.`,
      },
    ]);
    expect(project.read(FILES[scope])).toBe(content);
  });

  it('is left alone without a skip when there is nothing to write', async () => {
    project.write(ANTIGRAVITY_HOOKS_FILE, '{ broken');
    expect(await run(null)).toEqual([]);
    expect(await run(null, { features: ['rules'] })).toEqual([]);
  });
});

describe('a broken Antigravity hooks.json that still names the generated group', () => {
  const content = `{ "${GROUP}": { "Stop": [] }`;

  it.each([
    ['project', ['hooks']],
    ['global', ['hooks']],
    ['project', ['rules']],
    ['global', ['rules']],
  ] as const)('is reported in %s scope with only %j on', async (scope, features) => {
    project.write(FILES[scope], content);
    expect(await run(null, { scope, features: [...features] })).toEqual([
      {
        target: 'antigravity',
        path: FILES[scope],
        content,
        status: 'skipped',
        skipReason: `Antigravity ${FILES[scope]} is not a JSON object. Fix it, then generate again.`,
      },
    ]);
  });
});

describe('event lists written by versions before named groups', () => {
  const hooks: Hooks = {
    PreToolUse: [{ matcher: 'Bash', command: 'echo a', timeout: 7 }],
    UserPromptSubmit: [{ matcher: '*', type: 'prompt', command: 'Think', prompt: 'Think' }],
  };
  const old = {
    PreToolUse: [{ matcher: 'Bash', hooks: [{ ...command('echo a'), timeout: 7 }] }],
    UserPromptSubmit: [{ matcher: '*', hooks: [{ type: 'prompt', prompt: 'Think' }] }],
  };
  const mine = { Stop: [command('echo mine')] };

  it('are removed when they equal the old output', async () => {
    project.write(ANTIGRAVITY_HOOKS_FILE, JSON.stringify({ mine, ...old }));
    await run(hooks);
    expect(readJson()).toEqual({
      mine,
      [GROUP]: {
        PreToolUse: [{ matcher: 'run_command', hooks: [{ ...command('echo a'), timeout: 7 }] }],
      },
    });
  });

  it('are kept when somebody changed them', async () => {
    const edited = [{ matcher: 'Bash', hooks: [command('echo edited')] }];
    project.write(ANTIGRAVITY_HOOKS_FILE, JSON.stringify({ ...old, PreToolUse: edited }));
    await run(hooks);
    expect(readJson()).toEqual({
      PreToolUse: edited,
      [GROUP]: {
        PreToolUse: [{ matcher: 'run_command', hooks: [{ ...command('echo a'), timeout: 7 }] }],
      },
    });
  });

  it.each([['hooks'], ['rules']])(
    'are removed when nothing replaces them, with only %s on',
    async (feature) => {
      const only = { UserPromptSubmit: hooks.UserPromptSubmit };
      project.write(
        ANTIGRAVITY_HOOKS_FILE,
        JSON.stringify({ mine, UserPromptSubmit: old.UserPromptSubmit }),
      );
      await run(only, { features: [feature] });
      expect(readJson()).toEqual({ mine });
    },
  );
});

describe('an old hooks.json when canonical hooks change with the upgrade', () => {
  const bashGroup = (text: string): Json => ({ matcher: 'Bash', hooks: [command(text)] });
  const old = {
    PreToolUse: [bashGroup('echo old')],
    UserPromptSubmit: [{ matcher: '*', hooks: [command('echo prompt')] }],
  };
  const mine = { Stop: [command('echo mine')] };
  const hooks: Hooks = { PreToolUse: [{ matcher: 'Bash', command: 'echo new' }] };
  const written = {
    [GROUP]: { PreToolUse: [{ matcher: 'run_command', hooks: [command('echo new')] }] },
  };

  /** A lock that says the last run wrote `content`. */
  async function lock(path: string, content: string): Promise<void> {
    project.write('.agentsmesh/hooks.yaml', '');
    await writeLock(join(project.root(), '.agentsmesh'), {
      generatedAt: '',
      generatedBy: '',
      libVersion: '',
      checksums: {},
      extends: {},
      packs: {},
      outputs: buildOutputChecksums([{ target: 'antigravity', path, content, status: 'created' }]),
    });
  }

  it.each(['project', 'global'] as const)(
    'loses every old list the lock proves unedited in %s scope',
    async (scope) => {
      const text = JSON.stringify({ mine, ...old });
      project.write(FILES[scope], text);
      await lock(FILES[scope], text);
      await run(hooks, { scope });
      expect(readJson(FILES[scope])).toEqual({ mine, ...written });
    },
  );

  it.each([['hooks'], ['rules']])('loses them without any new hook, with %s on', async (on) => {
    const text = JSON.stringify({ mine, ...old });
    project.write(ANTIGRAVITY_HOOKS_FILE, text);
    await lock(ANTIGRAVITY_HOOKS_FILE, text);
    await run(null, { features: [on] });
    expect(readJson()).toEqual({ mine });
  });

  it('keeps them when the file was edited since', async () => {
    project.write(ANTIGRAVITY_HOOKS_FILE, JSON.stringify({ mine, ...old }));
    await lock(ANTIGRAVITY_HOOKS_FILE, JSON.stringify({ ...old }));
    await run(hooks);
    expect(readJson()).toEqual({ mine, ...old, ...written });
  });

  it('keeps lists of the user in a file this version wrote', async () => {
    const text = JSON.stringify({ ...old, [GROUP]: { Stop: [command('echo stop')] } });
    project.write(ANTIGRAVITY_HOOKS_FILE, text);
    await lock(ANTIGRAVITY_HOOKS_FILE, text);
    await run(hooks);
    expect(readJson()).toEqual({ ...old, ...written });
  });

  // Else the next run would take the lists of the user for old output.
  it('does not claim a file in which only user groups run the hooks', async () => {
    const user = { PreToolUse: [{ matcher: 'run_command', hooks: [command('echo new')] }] };
    const text = JSON.stringify({ mine: user, ...old });
    project.write(ANTIGRAVITY_HOOKS_FILE, text);
    const results = await run(hooks);
    expect(results.map(({ path, status, isCleanup }) => [path, status, isCleanup])).toEqual([
      [ANTIGRAVITY_HOOKS_FILE, 'unchanged', true],
    ]);
    expect(project.read(ANTIGRAVITY_HOOKS_FILE)).toBe(text);
  });
});

describe('revoking the generated group', () => {
  const mine = { enabled: false, Stop: [command('echo mine')] };
  const generated = { Stop: [command('echo stop')] };
  const hooks: Hooks = { Stop: [{ matcher: '*', command: 'echo stop' }] };

  it.each(['project', 'global'] as const)(
    'happens when the hooks feature is turned off in %s scope, and user groups stay',
    async (scope) => {
      project.write(FILES[scope], JSON.stringify({ mine }));
      await run(hooks, { scope });
      expect(readJson(FILES[scope])).toEqual({ mine, [GROUP]: generated });
      const results = await run(hooks, { scope, features: ['rules'] });
      expect(results.map(({ path, status }) => [path, status])).toEqual([
        [FILES[scope], 'updated'],
      ]);
      expect(readJson(FILES[scope])).toEqual({ mine });
      expect(await run(hooks, { scope, features: ['rules'] })).toEqual([]);
    },
  );

  it('happens when canonical has no hooks left', async () => {
    project.write(ANTIGRAVITY_HOOKS_FILE, JSON.stringify({ mine, [GROUP]: generated }));
    await run(null);
    expect(readJson()).toEqual({ mine });
  });
});
