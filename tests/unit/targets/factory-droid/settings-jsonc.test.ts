/** `.factory/settings.json` may hold comments, a BOM and trailing commas; Factory accepts them. */
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { useTempProject } from '../../../helpers/temp-project.js';
import { generate } from '../../../../src/core/generate/engine.js';
import type { ValidatedConfig } from '../../../../src/config/core/schema.js';
import type { GenerateResult, Hooks, Permissions } from '../../../../src/core/types.js';
import { importFromFactoryDroid } from '../../../../src/targets/factory-droid/importer.js';

const HOOKS = '.factory/hooks.json';
const OWNER = '.factory/.agentsmesh-hook-ownership.json';
const SETTINGS = '.factory/settings.json';
const GUARD: Hooks = { PreToolUse: [{ matcher: 'Bash', command: 'guard' }] };
const BROKEN = '{ "hooks": ';

const project = useTempProject('am-factory-settings-');

async function run(
  canonical: { hooks?: Hooks; permissions?: Permissions },
  scope: 'project' | 'global' = 'project',
): Promise<GenerateResult[]> {
  const config: ValidatedConfig = {
    version: 1,
    targets: ['factory-droid'],
    features: ['hooks', 'permissions'],
    extends: [],
    overrides: {},
    collaboration: { strategy: 'merge', lock_features: [] },
    plugins: [],
    pluginTargets: [],
  };
  const results = await generate({
    config,
    canonical: {
      rules: [],
      commands: [],
      agents: [],
      skills: [],
      mcp: null,
      permissions: canonical.permissions ?? null,
      hooks: canonical.hooks ?? null,
      ignore: [],
    },
    projectRoot: project.root(),
    scope,
  });
  for (const { path, content, status } of results) {
    if (status === 'created' || status === 'updated') project.write(path, content);
  }
  return results;
}

const statuses = (results: GenerateResult[]): string[][] =>
  results.map(({ path, status }) => [path, status]);

describe.each(['project', 'global'] as const)('Factory settings.json in %s scope', (scope) => {
  it('keeps the event of a commented file, and says that canonical hooks are not written', async () => {
    const commented = `\uFEFF{
  // my own guard
  "hooks": { "PreToolUse": [{ "hooks": [{ "type": "command", "command": "mine" }] }], },
}`;
    project.write(SETTINGS, commented);
    const results = await run({ hooks: GUARD }, scope);
    expect(results.map(({ path, status, skipReason }) => [path, status, skipReason])).toEqual([
      [
        SETTINGS,
        'skipped',
        'Factory settings.json has its own hooks for PreToolUse, and hooks.json would replace them, so canonical hooks for PreToolUse are not written. Move them to .factory/hooks.json or .agentsmesh/hooks.yaml, then generate again.',
      ],
    ]);
    expect(project.read(SETTINGS)).toBe(commented);
  });

  it('is named in the skip reason when nobody can parse it', async () => {
    project.write(SETTINGS, BROKEN);
    expect(await run({ hooks: GUARD }, scope)).toEqual([
      {
        target: 'factory-droid',
        path: HOOKS,
        content: '',
        status: 'skipped',
        skipReason:
          'Factory settings.json is not valid JSON, so agentsmesh cannot see which hooks it defines. Fix it, then generate again.',
      },
    ]);
  });

  it('does not stop the removal of generated hooks when nobody can parse it', async () => {
    await run({ hooks: GUARD }, scope);
    project.write(SETTINGS, BROKEN);
    expect(statuses(await run({}, scope))).toEqual([[HOOKS, 'updated']]);
    expect(project.read(HOOKS)).toBe('{}');
  });

  it('gets canonical permissions between the comments of the user', async () => {
    project.write(
      SETTINGS,
      `{
  // the model I like
  "model": "opus",
  "commandDenylist": ["old"], // replaced
}`,
    );
    await run({ permissions: { allow: ['Bash(ls)'], deny: ['Bash(rm:*)'] } }, scope);
    expect(project.read(SETTINGS)).toBe(`{
  // the model I like
  "model": "opus",
  "commandDenylist": [
    "Bash(rm:*)"
  ],
  "commandAllowlist": [
    "Bash(ls)"
  ], // replaced
}`);
    const again = await run({ permissions: { allow: ['Bash(ls)'], deny: ['Bash(rm:*)'] } }, scope);
    expect(statuses(again)).toEqual([[SETTINGS, 'unchanged']]);
  });

  it('is reported when canonical permissions cannot be written into it', async () => {
    project.write(SETTINGS, BROKEN);
    const results = await run({ permissions: { allow: [], deny: ['Bash(rm:*)'] } }, scope);
    expect(statuses(results)).toEqual([[SETTINGS, 'skipped']]);
    expect(results[0]!.skipReason).toBe(
      `${SETTINGS} is not valid JSON, so agentsmesh left it as it is. Fix it, then generate again.`,
    );
    expect(project.read(SETTINGS)).toBe(BROKEN);
    expect(await run({ permissions: { allow: [], deny: [] } }, scope)).toEqual([]);
  });

  it('is imported with its comments', async () => {
    project.write(
      SETTINGS,
      `{
  "commandDenylist": ["Bash(rm:*)"], // never
  "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "done" }] }] },
}`,
    );
    project.write(HOOKS, '{ /* off */ "PreToolUse": [], }');
    await importFromFactoryDroid(project.root(), { scope });
    expect(parse(project.read('.agentsmesh/permissions.yaml'))).toEqual({ deny: ['Bash(rm:*)'] });
    expect(parse(project.read('.agentsmesh/hooks.yaml'))).toEqual({
      Stop: [{ matcher: '*', type: 'command', command: 'done' }],
    });
  });
});

describe('Factory hook ownership', () => {
  it('is not left behind when nothing is generated any more', async () => {
    await run({ hooks: GUARD });
    expect(Object.keys(JSON.parse(project.read(OWNER)) as object)).toEqual(['PreToolUse']);
    expect(statuses(await run({}))).toEqual([[HOOKS, 'updated']]);
  });
});
