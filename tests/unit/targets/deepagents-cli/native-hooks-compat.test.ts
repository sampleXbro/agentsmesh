import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { useTempProject } from '../../../helpers/temp-project.js';
import { buildOutputChecksums } from '../../../../src/config/core/lock-outputs.js';
import { writeLock } from '../../../../src/config/core/lock.js';
import { AB_HOOKS } from '../../../../src/core/canonical-paths.js';
import type { CanonicalFiles, GenerateResult, ImportResult } from '../../../../src/core/types.js';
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

const canonical = {
  hooks: { Stop: [{ matcher: '', command: 'echo finished' }] },
} as unknown as CanonicalFiles;
const native = { hooks: [{ type: 'command', command: 'echo finished' }] };
const project = useTempProject('am-deep-hooks-compat-');

async function run(
  features: string[] = ['hooks'],
  files: CanonicalFiles = canonical,
): Promise<GenerateResult[]> {
  return generateDeepagentsNativeHooks(files, project.root(), new Set(features));
}

/** Seeds the file and a lock that says agentsmesh wrote `locked` there. */
async function seedLocked(content: string, locked: string = content): Promise<void> {
  project.write(FILE, content);
  project.write('.agentsmesh/hooks.yaml', '');
  await writeLock(join(project.root(), '.agentsmesh'), {
    generatedAt: '',
    generatedBy: '',
    libVersion: '',
    checksums: {},
    extends: {},
    packs: {},
    outputs: buildOutputChecksums([
      { target: 'deepagents-cli', path: FILE, content: locked, status: 'created' },
    ]),
  });
}

const oldHook = (text: string, event: string): Record<string, unknown> => ({
  command: ['bash', '-c', text],
  events: [event],
});

describe('Deep Agents hook compatibility boundaries', () => {
  it('can project without a matcher but rejects missing commands and non-finite timeouts', () => {
    expect(
      toDeepagentsNativeGroups({
        Stop: [
          { matcher: '', command: 'echo finished', timeout: Infinity },
          { matcher: '*', command: ' ' },
          { matcher: '', command: 'do not execute', type: 'prompt' },
        ],
        SessionStart: undefined,
      }),
    ).toEqual({ Stop: [native] });
  });

  it('omits unsupported execution semantics without dropping adjacent plain commands', () => {
    expect(
      importDeepagentsNativeGroups({
        NotAnEvent: [native],
        PreToolUse: null,
        Stop: [
          false,
          {},
          { ...native, matcher: 3 },
          {
            hooks: [
              null,
              { type: 'command' },
              { type: 'prompt', prompt: 'unsupported' },
              { type: 'command', command: 'echo background', async: true },
              { type: 'command', command: 'echo finished', timeout: -1 },
            ],
          },
          { ...native, matcher: 'invalid' },
        ],
      }),
    ).toEqual({
      hooks: { Stop: [{ matcher: '*', type: 'command', command: 'echo finished' }] },
      leftOut: new Map([
        ['PreToolUse', null],
        ['Stop', ['', 'echo finished', '', 'unsupported', 'echo background', 'echo finished']],
      ]),
    });
  });

  it('does not claim identical user data, and says which event it could not add to', async () => {
    const base = {
      hooks: { Stop: [native], PreToolUse: { note: 'leave invalid native data untouched' } },
    };
    project.write(FILE, JSON.stringify(base));
    const hooks = {
      ...canonical.hooks,
      PreToolUse: [{ matcher: 'Read', command: 'echo generated' }],
    };
    const results = await run(['hooks'], { ...canonical, hooks });
    expect(results.map(({ path, status, skipReason }) => ({ path, status, skipReason }))).toEqual([
      { path: FILE, status: 'unchanged', skipReason: undefined },
      {
        path: FILE,
        status: 'skipped',
        skipReason:
          'Deep Agents hooks.json has a value that is not a list for PreToolUse, so canonical hooks for PreToolUse are not written. Make it a list or remove it, then generate again.',
      },
    ]);
    expect(JSON.parse(results[0]!.content)).toEqual(base);
  });
});

describe('hook lists written by older versions', () => {
  const old = JSON.stringify({ version: 1, hooks: [oldHook('echo finished', 'task.complete')] });
  const oldFormat = {
    target: 'deepagents-cli',
    path: FILE,
    status: 'skipped',
    skipReason: `Deep Agents ${FILE} uses the old hook list format and holds hooks agentsmesh did not write. Migrate it to Hooks v2, then generate again.`,
  };

  it('are rewritten to v2 groups with a record when nobody touched them', async () => {
    await seedLocked(old);
    const [file, record, ...rest] = await run();
    expect(rest).toEqual([]);
    expect(file).toMatchObject({ path: FILE, status: 'updated' });
    expect(JSON.parse(file!.content)).toEqual({ version: 1, hooks: { Stop: [native] } });
    expect(record).toMatchObject({ path: OWNERSHIP, status: 'created' });
    expect(Object.keys(JSON.parse(record!.content) as object)).toEqual(['Stop']);
  });

  it('are emptied when nobody touched them and the feature is off', async () => {
    await seedLocked(old);
    const results = await run([]);
    expect(results.map(({ path }) => path)).toEqual([FILE]);
    expect(JSON.parse(results[0]!.content)).toEqual({ version: 1, hooks: {} });
  });

  it('are skipped with a reason after an edit by hand', async () => {
    const edited = old.replace('echo finished', 'echo edited');
    await seedLocked(edited, old);
    expect(await run()).toEqual([{ ...oldFormat, content: edited }]);
    expect(await run([])).toEqual([]);
  });

  it.each([
    ['an event agentsmesh never wrote', oldHook('notify', 'tool.error')],
    ['no event list, so it runs on every event', { command: ['notify'] }],
    ['a shape that is not a hook', 'notify'],
  ])('are skipped when they hold a user hook with %s', async (_label, user) => {
    const content = JSON.stringify({ hooks: [user, oldHook('echo finished', 'task.complete')] });
    await seedLocked(content);
    expect(await run()).toEqual([{ ...oldFormat, content }]);
  });
});

describe('importDeepagentsNativeHooks', () => {
  const importHooks = async (): Promise<ImportResult[]> => {
    const results: ImportResult[] = [];
    await importDeepagentsNativeHooks(project.root(), results);
    return results;
  };

  it('imports nothing when the file is missing', async () => {
    expect(await importHooks()).toEqual([]);
  });

  it.each([
    '{ broken',
    'null',
    '42',
    JSON.stringify({ hooks: { NotAnEvent: [native] } }),
    JSON.stringify({ hooks: [oldHook('echo hi', 'tool.error')] }),
  ])('imports nothing from %s', async (content) => {
    project.write(FILE, content);
    expect(await importHooks()).toEqual([]);
    expect(() => project.read(AB_HOOKS)).toThrow('ENOENT');
  });

  it('reads legacy dotted-event hooks back into canonical YAML', async () => {
    project.write(FILE, JSON.stringify({ hooks: [oldHook('echo old', 'session.start')] }));
    expect(await importHooks()).toEqual([
      {
        fromTool: 'deepagents-cli',
        feature: 'hooks',
        fromPath: join(project.root(), FILE),
        toPath: AB_HOOKS,
      },
    ]);
    expect(parseYaml(project.read(AB_HOOKS))).toEqual({
      SessionStart: [{ matcher: '', type: 'command', command: 'echo old' }],
    });
  });
});
