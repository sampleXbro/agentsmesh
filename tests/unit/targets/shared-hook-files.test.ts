/** Hook files a tool shares with the user, through whole `generate` and `check` runs. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { useTempProject } from '../../helpers/temp-project.js';
import { runCheck } from '../../../src/cli/commands/check.js';
import { runGenerate } from '../../../src/cli/commands/generate.js';
import type { Hooks } from '../../../src/core/hook-types.js';
import type { TargetLayoutScope } from '../../../src/targets/catalog/target-descriptor.js';

const project = useTempProject('am-shared-hook-files-');
const SCOPES = ['project', 'global'] as const;
const hooks: Hooks = {
  PreToolUse: [{ matcher: 'Bash', command: 'guard' }],
  PostToolUse: [{ matcher: 'Bash', command: 'after' }],
};
const group = (command: string): unknown => ({
  matcher: 'Bash',
  hooks: [{ type: 'command', command }],
});
const written = { PostToolUse: [group('after')] };
const all = { PreToolUse: [group('guard')], ...written };

const flags = (scope: TargetLayoutScope): { global?: true } =>
  scope === 'global' ? { global: true } : {};
const generate = (scope: TargetLayoutScope, more = {}): ReturnType<typeof runGenerate> =>
  runGenerate({ ...flags(scope), ...more }, project.root(), { printMatrix: false });
const readJson = (path: string): unknown => JSON.parse(project.read(path));

function setUp(scope: TargetLayoutScope, target: string, canonical: Hooks = hooks): void {
  const config = scope === 'global' ? '.agentsmesh/agentsmesh.yaml' : 'agentsmesh.yaml';
  project.write(config, stringify({ version: 1, targets: [target], features: ['hooks'] }));
  project.write('.agentsmesh/hooks.yaml', stringify(canonical));
}

async function checkCodes(scope: TargetLayoutScope): Promise<[check: number, generate: number]> {
  const { exitCode } = await runCheck(flags(scope), project.root());
  return [exitCode, (await generate(scope, { check: true })).exitCode];
}

beforeEach(() => {
  vi.stubEnv('HOME', project.root());
  vi.stubEnv('USERPROFILE', project.root());
});
afterEach(() => vi.unstubAllEnvs());

interface BlockedEvent {
  readonly target: string;
  readonly native: readonly [path: string, content: unknown];
  readonly reason: string;
  /** The hooks file after the run. */
  readonly file: readonly [path: string, content: unknown];
  /** The user's fix for the native file, and the hooks file after the next run. */
  readonly fixed: readonly [native: unknown, file: unknown];
}

const settings = { hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'mine' }] }] } };
const noList = (tool: string): string =>
  `${tool} hooks.json has a value that is not a list for PreToolUse, so canonical hooks for PreToolUse are not written. Make it a list or remove it, then generate again.`;

const BLOCKED: readonly BlockedEvent[] = [
  {
    target: 'factory-droid',
    native: ['.factory/settings.json', settings],
    reason:
      'Factory settings.json has its own hooks for PreToolUse, and hooks.json would replace them, so canonical hooks for PreToolUse are not written. Move them to .factory/hooks.json or .agentsmesh/hooks.yaml, then generate again.',
    file: ['.factory/hooks.json', written],
    fixed: [{ hooks: {} }, all],
  },
  {
    target: 'factory-droid',
    native: ['.factory/hooks.json', { PreToolUse: 'x' }],
    reason: noList('Factory'),
    file: ['.factory/hooks.json', { PreToolUse: 'x', ...written }],
    fixed: [{}, all],
  },
  {
    target: 'trae',
    native: ['.trae/hooks.json', { version: 1, hooks: { PreToolUse: {} } }],
    reason: noList('TRAE'),
    file: ['.trae/hooks.json', { version: 1, hooks: { PreToolUse: {}, ...written } }],
    fixed: [{ version: 1 }, { version: 1, hooks: all }],
  },
  {
    target: 'deepagents-cli',
    native: ['.deepagents/hooks.json', { hooks: { PreToolUse: {} } }],
    reason: noList('Deep Agents'),
    file: ['.deepagents/hooks.json', { hooks: { PreToolUse: {}, ...written } }],
    fixed: [{}, { hooks: all }],
  },
];

describe.each(BLOCKED.flatMap((test) => SCOPES.map((scope) => ({ ...test, scope }))))(
  'an event $target cannot take in $native.0 in $scope scope',
  ({ target, native, reason, file, fixed, scope }) => {
    it('is skipped, fails both checks until it is fixed, and stops no other event', async () => {
      const [path, content] = native;
      setUp(scope, target);
      project.write(path, JSON.stringify(content));
      for (const status of ['created', 'unchanged']) {
        const { data } = await generate(scope);
        expect(data.skipped).toEqual([{ path, target, reason }]);
        expect(data.notices).toBeUndefined();
        expect(data.files.map((result) => result.status === 'unchanged')).toEqual(
          data.files.map(() => status === 'unchanged'),
        );
        expect(readJson(file[0])).toEqual(file[1]);
        expect(await checkCodes(scope)).toEqual([1, 1]);
      }

      project.write(path, JSON.stringify(fixed[0]));
      expect((await generate(scope)).data.skipped).toBeUndefined();
      expect(readJson(file[0])).toEqual(fixed[1]);
      expect(await checkCodes(scope)).toEqual([0, 0]);
    });

    it('is skipped alone when canonical has no other event', async () => {
      const [path, content] = native;
      setUp(scope, target, { PreToolUse: hooks.PreToolUse! });
      const before = JSON.stringify(content);
      project.write(path, before);
      const { data } = await generate(scope);
      expect(data.skipped).toEqual([{ path, target, reason }]);
      expect(project.read(path)).toBe(before);
      expect(existsSync(join(project.root(), file[0]))).toBe(path === file[0]);
      expect(await checkCodes(scope)).toEqual([1, 1]);
    });
  },
);

describe('a blank hooks file', () => {
  const FILES = [
    ['factory-droid', 'project', '.factory/hooks.json', all],
    ['factory-droid', 'global', '.factory/hooks.json', all],
    ['trae', 'project', '.trae/hooks.json', { version: 1, hooks: all }],
    ['trae', 'global', '.trae/hooks.json', { version: 1, hooks: all }],
    ['deepagents-cli', 'project', '.deepagents/hooks.json', { hooks: all }],
    ['deepagents-cli', 'global', '.deepagents/hooks.json', { hooks: all }],
    ['antigravity', 'project', '.agents/hooks.json', null],
    ['antigravity', 'global', '.gemini/config/hooks.json', null],
  ] as const;
  const native = (event: string, command: string): unknown => ({
    [event]: [{ matcher: 'run_command', hooks: [{ type: 'command', command }] }],
  });
  const antigravity = {
    'agentsmesh-generated': {
      ...(native('PreToolUse', 'guard') as object),
      ...(native('PostToolUse', 'after') as object),
    },
  };
  const CASES = FILES.flatMap((row) => ['', ' \n\t'].map((blank) => [...row, blank] as const));

  it.each(CASES)(
    'of %s is filled in %s scope (%s)',
    async (target, scope, path, expected, blank) => {
      setUp(scope, target);
      project.write(path, blank);
      const { data } = await generate(scope);
      expect(data.skipped).toBeUndefined();
      expect(readJson(path)).toEqual(expected ?? antigravity);
      expect(await checkCodes(scope)).toEqual([0, 0]);
    },
  );

  it.each(CASES)(
    'of %s is left alone in %s scope without canonical hooks (%s)',
    async (target, scope, path, _expected, blank) => {
      setUp(scope, target);
      await generate(scope);
      project.write(path, blank);
      project.write('.agentsmesh/hooks.yaml', '{}\n');
      expect((await generate(scope)).data.skipped).toBeUndefined();
      expect(project.read(path)).toBe(blank);
      expect(await checkCodes(scope)).toEqual([0, 0]);
    },
  );
});
