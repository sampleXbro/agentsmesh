import { describe, expect, it } from 'vitest';
import { useTempProject } from '../../../helpers/temp-project.js';
import { generate } from '../../../../src/core/generate/engine.js';
import type { GenerateResult, Hooks } from '../../../../src/core/types.js';
import type { TargetLayoutScope } from '../../../../src/targets/catalog/target-descriptor.js';
import { parseKiroHookFile } from '../../../../src/targets/kiro/hook-format.js';

const project = useTempProject('am-kiro-hook-dedupe-');
const FOO = '.kiro/hooks/foo.json';
const STOP_1 = '.kiro/hooks/stop-1.json';

type Json = Record<string, unknown>;
const run = (command: string): Json => ({ type: 'command', command });
const nativeHook = (extra: Json = {}): Json => ({
  name: 'My hook',
  trigger: 'Stop',
  action: run('echo a'),
  ...extra,
});
const file = (...hooks: Json[]): string => JSON.stringify({ version: 'v1', hooks });

async function generateHooks(
  hooks: Hooks,
  scope: TargetLayoutScope = 'project',
): Promise<GenerateResult[]> {
  return generate({
    config: {
      version: 1,
      targets: ['kiro'],
      features: ['hooks'],
      extends: [],
      overrides: {},
      collaboration: { strategy: 'merge', lock_features: [] },
      plugins: [],
      pluginTargets: [],
    },
    canonical: {
      rules: [],
      commands: [],
      agents: [],
      skills: [],
      mcp: null,
      permissions: null,
      hooks,
      ignore: [],
    },
    projectRoot: project.root(),
    scope,
  });
}

const statuses = (results: GenerateResult[]): string[][] =>
  results.map(({ path, status }) => [path, status]);
const stopA: Hooks = { Stop: [{ matcher: '*', type: 'command', command: 'echo a' }] };

describe('a hook the user already has in a Kiro file', () => {
  it.each(['project', 'global'] as const)('is not written again in %s scope', async (scope) => {
    project.write(FOO, file(nativeHook()));
    expect(
      statuses(
        await generateHooks({ Stop: [...stopA.Stop!, { matcher: '*', command: 'echo b' }] }, scope),
      ),
    ).toEqual([['.kiro/hooks/stop-2.json', 'created']]);
  });

  it('is not written again after an import', async () => {
    const native = file(
      nativeHook({ trigger: 'PreToolUse', matcher: 'shell', timeout: 5 }),
      nativeHook({ action: { type: 'agent', prompt: 'Review it' } }),
    );
    project.write(FOO, native);
    const hooks: Hooks = {};
    for (const { event, entry } of parseKiroHookFile(native)!.entries)
      (hooks[event] ??= []).push(entry);
    expect(Object.keys(hooks)).toEqual(['PreToolUse', 'Stop']);
    expect(await generateHooks(hooks)).toEqual([]);
  });

  it.each([
    ['another trigger', { trigger: 'UserPromptSubmit' }],
    ['another matcher', { matcher: 'shell' }],
    ['another command', { action: run('echo b') }],
    ['no effect, because it is disabled', { enabled: false }],
    ['no usable action', { action: 'echo a' }],
    ['an action without a type, which Kiro needs', { action: { command: 'echo a' } }],
    ['a matcher that is no text', { matcher: 3 }],
  ])('counts as a different hook with %s', async (_label, extra) => {
    project.write(FOO, file(nativeHook(extra)));
    expect(statuses(await generateHooks(stopA))).toEqual([[STOP_1, 'created']]);
  });

  it.each([
    ['an empty matcher', { matcher: '' }],
    ['a null matcher', { matcher: null }],
    ['spaces around the command', { action: run(' echo a ') }],
  ])('is found with %s', async (_label, extra) => {
    project.write(FOO, file(nativeHook(extra)));
    expect(await generateHooks(stopA)).toEqual([]);
  });

  it('is found when an agent action has a timeout, which Kiro ignores', async () => {
    project.write(
      FOO,
      file(nativeHook({ timeout: 9, action: { type: 'agent', prompt: 'Think' } })),
    );
    const hooks: Hooks = {
      Stop: [{ matcher: '*', type: 'prompt', command: 'Think', prompt: 'Think' }],
    };
    expect(await generateHooks(hooks)).toEqual([]);
  });

  it('is reported when it asks for a confirmation first', async () => {
    const content = file(nativeHook({ confirm: { question: 'Run it?' } }));
    project.write(FOO, content);
    expect(await generateHooks(stopA)).toEqual([
      {
        target: 'kiro',
        path: FOO,
        content,
        status: 'skipped',
        skipReason: `Kiro ${FOO} already runs this Stop hook after a confirmation, so it is not written again without one. Remove one of the two.`,
      },
    ]);
  });
});

describe('a Kiro file at a path agentsmesh writes', () => {
  it('is updated when agentsmesh wrote it, also in the old Stop shape', async () => {
    project.write(STOP_1, file(nativeHook({ name: 'stop-1', action: run('echo old') })));
    project.write(
      '.kiro/hooks/subagent-stop-1.json',
      file(nativeHook({ name: 'subagent-stop-1', action: run('echo a') })),
    );
    expect(
      statuses(
        await generateHooks({ ...stopA, SubagentStop: [{ matcher: '*', command: 'echo a' }] }),
      ),
    ).toEqual([
      [STOP_1, 'updated'],
      ['.kiro/hooks/subagent-stop-1.json', 'updated'],
    ]);
  });

  it.each([
    ['has another name', file(nativeHook({ action: run('echo mine') }))],
    [
      'holds a second hook',
      file(nativeHook({ name: 'stop-1' }), nativeHook({ name: 'mine', trigger: 'PostToolUse' })),
      { Stop: [{ matcher: '*', command: 'echo new' }] },
    ],
    ['was disabled by the user', file(nativeHook({ name: 'stop-1', enabled: false }))],
    ['is not a hook file', '{"mine":true}'],
  ])('is kept with a reason when it %s', async (_label, content, hooks: Hooks = stopA) => {
    project.write(STOP_1, content);
    expect(await generateHooks(hooks)).toEqual([
      {
        target: 'kiro',
        path: STOP_1,
        content,
        status: 'skipped',
        skipReason: `Kiro ${STOP_1} was changed or not written by agentsmesh, so it is kept. Rename or delete it, then generate again.`,
      },
    ]);
  });

  it('is replaced when it is not valid JSON', async () => {
    project.write(STOP_1, '<<<<<<< HEAD');
    expect(statuses(await generateHooks(stopA))).toEqual([[STOP_1, 'updated']]);
  });
});
