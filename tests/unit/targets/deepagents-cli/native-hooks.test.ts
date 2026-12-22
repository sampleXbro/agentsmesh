import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { useTempProject } from '../../../helpers/temp-project.js';
import { AB_HOOKS } from '../../../../src/core/canonical-paths.js';
import type { CanonicalFiles, GenerateResult, Hooks } from '../../../../src/core/types.js';
import { getTargetManagedOutputs } from '../../../../src/targets/catalog/builtin-targets.js';
import {
  DEEPAGENTS_CLI_GLOBAL_HOOKS_FILE as FILE,
  DEEPAGENTS_CLI_HOOK_OWNERSHIP_FILE as OWNERSHIP,
} from '../../../../src/targets/deepagents-cli/constants.js';
import { generateDeepagentsNativeHooks } from '../../../../src/targets/deepagents-cli/native-hooks.js';
import { toDeepagentsNativeGroups } from '../../../../src/targets/deepagents-cli/native-hooks-format.js';
import {
  importDeepagentsNativeGroups,
  importDeepagentsNativeHooks,
} from '../../../../src/targets/deepagents-cli/native-hooks-import.js';

const project = useTempProject('am-deep-hooks-');
const command = (text: string): Record<string, unknown> => ({ type: 'command', command: text });

/** Runs the generator and writes what it returns, like `agentsmesh generate`. */
async function run(hooks: Hooks | null, features: string[] = ['hooks']): Promise<GenerateResult[]> {
  const results = await generateDeepagentsNativeHooks(
    { hooks } as CanonicalFiles,
    project.root(),
    new Set(features),
  );
  for (const { path, content, status } of results) {
    if (status !== 'skipped') project.write(path, content);
  }
  // Cleanup removes a record the run did not return.
  if (!results.some(({ path }) => path === OWNERSHIP)) {
    rmSync(join(project.root(), OWNERSHIP), { force: true });
  }
  return results;
}

const statuses = (results: GenerateResult[]): string[][] =>
  results.map(({ path, status }) => [path, status]);
const readJson = (path: string): unknown => JSON.parse(project.read(path));

describe('Deep Agents Code Hooks v2 format', () => {
  it('uses native groups, with omission rather than expansion of unsupported matchers', () => {
    const groups = toDeepagentsNativeGroups({
      PostToolUse: [
        { matcher: 'Write', command: 'echo lint', timeout: 15 },
        { matcher: '*', command: 'echo after' },
      ],
      UserPromptSubmit: [{ matcher: 'Write', command: 'echo misplaced' }],
      SessionStart: [{ matcher: 'resume', command: 'echo resumed' }],
      Unknown: [{ matcher: '*', command: 'echo unknown' }],
    });
    expect(groups).toEqual({
      PostToolUse: [
        { matcher: 'Write', hooks: [{ type: 'command', command: 'echo lint', timeout: 15 }] },
        { hooks: [{ type: 'command', command: 'echo after' }] },
      ],
      SessionStart: [{ matcher: 'resume', hooks: [{ type: 'command', command: 'echo resumed' }] }],
    });
    expect(importDeepagentsNativeGroups(groups).hooks.PostToolUse).toEqual([
      { matcher: 'Write', type: 'command', command: 'echo lint', timeout: 15 },
      { matcher: '*', type: 'command', command: 'echo after' },
    ]);
  });

  it('rounds a fractional timeout up', () => {
    expect(
      toDeepagentsNativeGroups({ Stop: [{ matcher: '*', command: 'echo a', timeout: 1.5 }] }),
    ).toEqual({ Stop: [{ hooks: [{ ...command('echo a'), timeout: 2 }] }] });
  });

  it('does not translate explicit argv or a fail-closed native handler to a shell hook', () => {
    expect(
      importDeepagentsNativeGroups({
        PreToolUse: [
          {
            matcher: 'Bash',
            hooks: [
              { type: 'command', command: 'echo shell', argv: ['printf', 'original args'] },
              { type: 'command', command: 'echo guard', onError: 'deny' },
              { type: 'command', command: 'echo plain' },
            ],
          },
        ],
      }),
    ).toEqual({
      hooks: { PreToolUse: [{ matcher: 'Bash', type: 'command', command: 'echo plain' }] },
      leftOut: new Map([['PreToolUse', ['echo shell', 'echo guard']]]),
    });
  });
});

describe('Deep Agents hook ownership', () => {
  const hooks: Hooks = { PreToolUse: [{ matcher: 'Bash', command: 'echo owned' }] };
  const owned = { matcher: 'Bash', hooks: [command('echo owned')] };
  const user = {
    matcher: 'Bash',
    hooks: [{ ...command('echo user'), onError: 'deny', statusMessage: 'Policy' }],
  };

  it('is stored beside hooks.json, which holds no agentsmesh key', async () => {
    const results = await run(hooks);
    expect(statuses(results)).toEqual([
      [FILE, 'created'],
      [OWNERSHIP, 'created'],
    ]);
    expect(OWNERSHIP).toBe('.deepagents/.agentsmesh-hook-ownership.json');
    expect(readJson(FILE)).toEqual({ hooks: { PreToolUse: [owned] } });
    expect(readJson(OWNERSHIP)).toEqual({
      PreToolUse: [expect.stringMatching(/^[0-9a-f]{64}$/) as string],
    });
    expect(statuses(await run(hooks))).toEqual([
      [FILE, 'unchanged'],
      [OWNERSHIP, 'unchanged'],
    ]);
  });

  it.each(['project', 'global'] as const)(
    'lets cleanup remove the record but never hooks.json in %s scope',
    (scope) => {
      const managed = getTargetManagedOutputs('deepagents-cli', scope)!;
      expect(managed.files.filter((path) => path === FILE || path === OWNERSHIP)).toEqual([
        OWNERSHIP,
      ]);
      expect(managed.coOwnedFiles!.filter((path) => path === FILE)).toEqual([FILE]);
    },
  );

  it('covers only generated groups: user groups stay when the feature is turned off', async () => {
    const base = { notes: 'keep', hooks: { PreToolUse: [user] } };
    project.write(FILE, JSON.stringify(base));
    expect(statuses(await run(hooks))).toEqual([
      [FILE, 'updated'],
      [OWNERSHIP, 'created'],
    ]);
    expect(readJson(FILE)).toEqual({ ...base, hooks: { PreToolUse: [user, owned] } });
    expect(statuses(await run(hooks, []))).toEqual([[FILE, 'updated']]);
    expect(readJson(FILE)).toEqual(base);
    expect(existsSync(join(project.root(), OWNERSHIP))).toBe(false);
    expect(await run(hooks, [])).toEqual([]);
  });

  it('is kept as it was when hooks.json or the record cannot be read', async () => {
    await run(hooks);
    const record = project.read(OWNERSHIP);
    project.write(FILE, '{ broken');
    const kept = { target: 'deepagents-cli', path: OWNERSHIP, status: 'unchanged' };
    expect(await run(hooks)).toEqual([
      {
        target: 'deepagents-cli',
        path: FILE,
        content: '{ broken',
        status: 'skipped',
        skipReason: `Deep Agents ${FILE} is not a valid hooks file. Fix it, then generate again.`,
      },
      { ...kept, content: record, currentContent: record },
    ]);

    project.write(FILE, '{}');
    for (const broken of ['[]', '']) {
      project.write(OWNERSHIP, broken);
      expect(await run(null)).toEqual([
        {
          target: 'deepagents-cli',
          path: FILE,
          content: '{}',
          status: 'skipped',
          skipReason: `${OWNERSHIP} is not valid. Fix or delete it, then generate again.`,
        },
        { ...kept, content: broken, currentContent: broken },
      ]);
    }
  });

  it('gives back an empty event list', async () => {
    const base = { hooks: { PreToolUse: [] } };
    project.write(FILE, JSON.stringify(base));
    for (const status of ['updated', 'unchanged', 'unchanged']) {
      expect((await run(hooks))[0]!.status).toBe(status);
      expect(readJson(FILE)).toEqual({ hooks: { PreToolUse: [owned] } });
    }
    await run(null);
    expect(readJson(FILE)).toEqual(base);
  });
});

describe('Deep Agents: copies of a canonical hook in the file of the user', () => {
  const guard = command('guard');
  const hooks: Hooks = { PreToolUse: [{ matcher: 'Bash', command: 'guard' }] };
  const written = { matcher: 'Bash', hooks: [guard] };

  it.each([
    ['is async', { matcher: 'Bash', hooks: [{ ...guard, async: true }] }],
    ['has no type', { matcher: 'Bash', hooks: [{ command: 'guard' }] }],
    ['is a flat entry', { matcher: 'Bash', ...guard }],
  ])('are written again when the copy %s and so never runs', async (_label, group) => {
    project.write(FILE, JSON.stringify({ hooks: { PreToolUse: [group] } }));
    const [file] = await run(hooks);
    expect(file!.notices).toBeUndefined();
    expect(readJson(FILE)).toEqual({ hooks: { PreToolUse: [group, written] } });
  });

  it('are written again when a matcher makes Deep Agents reject the group', async () => {
    const group = { matcher: 'Bash', hooks: [guard] };
    project.write(FILE, JSON.stringify({ hooks: { Stop: [group] } }));
    await run({ Stop: [{ matcher: '*', command: 'guard' }] });
    expect(readJson(FILE)).toEqual({ hooks: { Stop: [group, { hooks: [guard] }] } });
  });

  it('are reported and not repeated when the copy runs an argv', async () => {
    const group = { matcher: 'Bash', hooks: [{ ...guard, argv: ['guard'] }] };
    const base = { hooks: { PreToolUse: [group] } };
    project.write(FILE, JSON.stringify(base));
    const results = await run(hooks);
    expect(results.map(({ path, notices }) => [path, notices])).toEqual([
      [
        FILE,
        [
          'Deep Agents hooks.json has a canonical PreToolUse hook that runs its argv instead; it is not written a second time.',
        ],
      ],
    ]);
    expect(readJson(FILE)).toEqual(base);
  });

  it('stay alone when the copy only adds onError', async () => {
    const base = {
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ ...guard, onError: 'deny' }] }] },
    };
    project.write(FILE, JSON.stringify(base));
    const results = await run(hooks);
    expect(results.map(({ status, notices }) => [status, notices])).toEqual([
      ['unchanged', undefined],
    ]);
  });
});

describe('Deep Agents import then generate', () => {
  async function importHooks(): Promise<Hooks> {
    await importDeepagentsNativeHooks(project.root(), []);
    return parseYaml(project.read(AB_HOOKS)) as Hooks;
  }

  it.each([
    ['a matcherless group', { Stop: [{ hooks: [command('echo a')] }] }],
    [
      'a multi-handler group',
      {
        PreToolUse: [
          { matcher: 'Bash', hooks: [command('echo a'), { ...command('echo b'), timeout: 1.5 }] },
        ],
      },
    ],
    ['a null matcher', { PreToolUse: [{ matcher: null, hooks: [command('echo a')] }] }],
    ['a command with spaces around it', { Stop: [{ hooks: [command(' echo a ')] }] }],
  ])('leaves %s unduplicated', async (_label, hooks) => {
    project.write(FILE, JSON.stringify({ hooks }));
    for (let cycle = 0; cycle < 2; cycle += 1) {
      const results = await run(await importHooks());
      expect(results.map(({ path }) => path)).toEqual([FILE]);
      expect(readJson(FILE)).toEqual({ hooks });
    }
  });
});

describe('Deep Agents hooks with nothing to write', () => {
  const hooks: Hooks = { Stop: [{ matcher: '', command: 'echo a' }] };

  it.each([
    ['the feature is off', hooks, []],
    ['canonical has no hooks', null, ['hooks']],
    ['no event is supported', { Unknown: [{ matcher: '*', command: 'echo a' }] }, ['hooks']],
  ])('return no output when %s', async (_label, canonical, features) => {
    expect(await run(canonical, features)).toEqual([]);
    project.write(FILE, '{ broken');
    expect(await run(canonical, features)).toEqual([]);
  });

  it('return no output when the user deleted hooks.json and the feature is off', async () => {
    project.write(OWNERSHIP, '{"Stop":["0"]}');
    expect(await run(hooks, [])).toEqual([]);
  });

  it('report the file as updated when only an empty list was there', async () => {
    project.write(OWNERSHIP, '{}');
    project.write(FILE, '{"hooks":[]}');
    expect(statuses(await run(hooks))).toEqual([
      [FILE, 'updated'],
      [OWNERSHIP, 'updated'],
    ]);
    expect(readJson(FILE)).toEqual({ hooks: { Stop: [{ hooks: [command('echo a')] }] } });
  });
});
