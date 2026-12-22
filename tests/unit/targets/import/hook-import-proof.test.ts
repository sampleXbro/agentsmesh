/**
 * An import removes a canonical hook only when agentsmesh had installed it in
 * that tool and it is gone from the tool's file now.
 */
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import { useTempProject } from '../../../helpers/temp-project.js';
import { runGenerate } from '../../../../src/cli/commands/generate.js';
import { runImport } from '../../../../src/cli/commands/import.js';
import type { HookEntry, Hooks } from '../../../../src/core/hook-types.js';
import type { TargetLayoutScope } from '../../../../src/targets/catalog/target-descriptor.js';
import { readGeneratedClineHook } from '../../../../src/targets/cline/hook-generator.js';
import { buildDispatcher } from '../../../../src/targets/cline/hook-runner.js';

type Json = Record<string, unknown>;

const HOOKS = '.agentsmesh/hooks.yaml';
const LOCK = '.agentsmesh/.lock';
const GROUP = 'agentsmesh-generated';
const project = useTempProject('am-hook-proof-');

const bash = (command: string): HookEntry => ({ matcher: 'Bash', command });
const canonical: Hooks = {
  PreToolUse: [bash('guard'), bash('other')],
  PostToolUse: [bash('after')],
};

interface Tool {
  readonly id: string;
  /** The native file that holds the guard hook. */
  readonly file: Readonly<Record<TargetLayoutScope, string>>;
  /** The file without the guard; null deletes it. */
  readonly drop: (text: string) => string | null;
  /** The guard is still there, but the tool does not always run it. */
  readonly off?: (text: string) => string;
  /** The tool's file when it cannot take the PreToolUse hooks. */
  readonly blocked: readonly [path: string, content: string];
  /** Where agentsmesh records what it installed. */
  readonly record: string;
}

const same = (path: string): Record<TargetLayoutScope, string> => ({
  project: path,
  global: path,
});

function edit(text: string, change: (json: Json) => void): string {
  const json = JSON.parse(text) as Json;
  change(json);
  return JSON.stringify(json, null, 2);
}

interface Group extends Json {
  hooks: Json[];
}

/** Changes the PreToolUse list of a file with matcher groups. */
const groups =
  (at: (json: Json) => Json, change: (list: Group[]) => Group[]) =>
  (text: string): string =>
    edit(text, (json) => {
      const events = at(json);
      events.PreToolUse = change(events.PreToolUse as Group[]);
    });
const withoutGuard = (list: Group[]): Group[] =>
  list.filter((g) => g.hooks[0]?.command !== 'guard');
const onGuard =
  (change: (group: Group) => Group) =>
  (list: Group[]): Group[] =>
    list.map((g) => (g.hooks[0]?.command === 'guard' ? change(g) : g));
const inHooks = (json: Json): Json => json.hooks as Json;
const noList = JSON.stringify({ hooks: { PreToolUse: {} } });

const TOOLS: readonly Tool[] = [
  {
    id: 'factory-droid',
    file: same('.factory/hooks.json'),
    drop: groups((json) => json, withoutGuard),
    off: groups(
      (json) => json,
      onGuard((g) => ({ ...g, commandRegex: '^rm' })),
    ),
    blocked: [
      '.factory/settings.json',
      JSON.stringify({
        hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'theirs' }] }] },
      }),
    ],
    record: '.factory/.agentsmesh-hook-ownership.json',
  },
  {
    id: 'trae',
    file: same('.trae/hooks.json'),
    drop: groups(inHooks, withoutGuard),
    off: groups(
      inHooks,
      onGuard((g) => ({ ...g, loop_limit: 3 })),
    ),
    blocked: ['.trae/hooks.json', noList],
    record: '.trae/.agentsmesh-hook-ownership.json',
  },
  {
    id: 'deepagents-cli',
    file: same('.deepagents/hooks.json'),
    drop: groups(inHooks, withoutGuard),
    off: groups(
      inHooks,
      onGuard((g) => ({ ...g, hooks: [{ ...g.hooks[0], onError: 'deny' }] })),
    ),
    blocked: ['.deepagents/hooks.json', noList],
    record: '.deepagents/.agentsmesh-hook-ownership.json',
  },
  {
    id: 'antigravity',
    file: { project: '.agents/hooks.json', global: '.gemini/config/hooks.json' },
    drop: groups((json) => json[GROUP] as Json, withoutGuard),
    off: (text) =>
      edit(text, (json) => {
        json.mine = { ...(json[GROUP] as Json), PreToolUse: [] };
        (json[GROUP] as Json).enabled = false;
      }),
    blocked: ['.agents/hooks.json', '{ broken'],
    record: LOCK,
  },
  {
    id: 'kiro',
    file: same('.kiro/hooks/pre-tool-use-1.json'),
    drop: () => null,
    off: (text) =>
      edit(text, (json) => {
        (json.hooks as Json[])[0]!.enabled = false;
      }),
    blocked: [
      '.kiro/hooks/pre-tool-use-1.json',
      JSON.stringify({
        version: 'v1',
        hooks: [{ name: 'x', trigger: 'Stop', action: { type: 'command', command: 'theirs' } }],
      }),
    ],
    record: LOCK,
  },
  {
    id: 'cline',
    file: same('.cline/hooks/PreToolUse.cjs'),
    drop: (text) => {
      const { event, entries } = readGeneratedClineHook(text)!;
      return buildDispatcher(
        event,
        entries.filter(({ command }) => command !== 'guard'),
      );
    },
    blocked: ['.cline/hooks/PreToolUse.cjs', 'process.exit(0);\n'],
    record: LOCK,
  },
];
const SCOPES = ['project', 'global'] as const;
const CASES = TOOLS.flatMap((tool) =>
  SCOPES.map((scope) => ({ id: tool.id, scope, tool, file: tool.file[scope] })),
);

const flags = (scope: TargetLayoutScope): { global?: true } =>
  scope === 'global' ? { global: true } : {};

function setUp(scope: TargetLayoutScope, targets: readonly string[], hooks: Hooks): void {
  const config = scope === 'global' ? '.agentsmesh/agentsmesh.yaml' : 'agentsmesh.yaml';
  project.write(config, stringify({ version: 1, targets, features: ['rules', 'hooks'] }));
  project.write('.agentsmesh/rules/_root.md', '---\nroot: true\n---\n# Root\n');
  project.write(HOOKS, stringify(hooks));
}

const generate = async (scope: TargetLayoutScope, more = {}): Promise<unknown> =>
  (await runGenerate({ ...flags(scope), ...more }, project.root(), { printMatrix: false })).data;
const importFrom = async (from: string, scope: TargetLayoutScope): Promise<void> => {
  await runImport({ ...flags(scope), from }, project.root());
};

/** The commands of `hooks.yaml`, sorted, since their order is not the point here. */
function commands(): Record<string, string[]> {
  const hooks = (parse(project.read(HOOKS)) ?? {}) as Record<string, HookEntry[]>;
  return Object.fromEntries(
    Object.entries(hooks).map(([event, list]) => [event, list.map((h) => h.command).sort()]),
  );
}

function change(file: string, by: (text: string) => string | null): void {
  const text = by(project.read(file));
  if (text === null) rmSync(join(project.root(), file));
  else project.write(file, text);
}
const editGuard = (text: string): string => text.replaceAll('"guard"', '"guard-v2"');

beforeEach(() => {
  vi.stubEnv('HOME', project.root());
  vi.stubEnv('USERPROFILE', project.root());
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(CASES)('import of $id hooks in $scope scope', ({ id, scope, tool, file }) => {
  it('changes nothing right after a generate', async () => {
    setUp(scope, [id], canonical);
    await generate(scope);
    const before = project.read(HOOKS);
    await importFrom(id, scope);
    expect(project.read(HOOKS)).toBe(before);
  });

  it('replaces a hook the user edited in the tool', async () => {
    setUp(scope, [id], canonical);
    await generate(scope);
    change(file, editGuard);
    await importFrom(id, scope);
    expect(commands()).toEqual({ PreToolUse: ['guard-v2', 'other'], PostToolUse: ['after'] });
  });

  it('removes a hook the user deleted in the tool', async () => {
    setUp(scope, [id], canonical);
    await generate(scope);
    change(file, tool.drop);
    await importFrom(id, scope);
    expect(commands()).toEqual({ PreToolUse: ['other'], PostToolUse: ['after'] });
  });

  it('keeps every hook when nothing proves agentsmesh installed them', async () => {
    setUp(scope, [id], canonical);
    await generate(scope);
    rmSync(join(project.root(), tool.record));
    change(file, editGuard);
    await importFrom(id, scope);
    expect(commands()).toEqual({
      PreToolUse: ['guard', 'guard-v2', 'other'],
      PostToolUse: ['after'],
    });
  });

  it('keeps a canonical hook added after the last generate', async () => {
    setUp(scope, [id], canonical);
    await generate(scope);
    project.write(
      HOOKS,
      stringify({ ...canonical, PreToolUse: [bash('new'), ...canonical.PreToolUse!] }),
    );
    await importFrom(id, scope);
    expect(commands()).toEqual({ PreToolUse: ['guard', 'new', 'other'], PostToolUse: ['after'] });
  });

  it('keeps a hook the tool did not get in a run for another target', async () => {
    setUp(scope, [id, 'claude-code'], canonical);
    await generate(scope);
    project.write(HOOKS, stringify({ ...canonical, PreToolUse: [bash('new')] }));
    await generate(scope, { targets: 'claude-code' });
    await importFrom(id, scope);
    expect(commands()).toEqual({ PreToolUse: ['guard', 'new', 'other'], PostToolUse: ['after'] });
  });
});

describe.each(CASES.filter(({ tool }) => tool.off))(
  'a hook that is switched off or limited in $id in $scope scope',
  ({ id, scope, tool, file }) => {
    it('stays in canonical', async () => {
      setUp(scope, [id], canonical);
      await generate(scope);
      change(file, tool.off!);
      await importFrom(id, scope);
      expect(commands()).toEqual({ PreToolUse: ['guard', 'other'], PostToolUse: ['after'] });
    });
  },
);

describe.each(CASES)('a hook $id never received in $scope scope', ({ id, scope, tool, file }) => {
  it('stays in canonical and in the other tools', async () => {
    const hooks: Hooks = { ...canonical, PreToolUse: [bash('./check.sh')] };
    setUp(scope, [id, 'claude-code'], hooks);
    const [path, content] = tool.blocked;
    project.write(id === 'antigravity' ? file : path, content);
    expect(await generate(scope)).toMatchObject({ skipped: [{ target: id }] });
    await importFrom(id, scope);
    await generate(scope);
    const settings = JSON.parse(project.read('.claude/settings.json')) as {
      hooks: Record<string, Group[]>;
    };
    const claude = settings.hooks.PreToolUse!.flatMap((g) => g.hooks.map((h) => h.command));
    const theirs = id === 'factory-droid' ? ['theirs'] : [];
    expect(commands().PreToolUse).toEqual(['./check.sh', ...theirs]);
    expect(commands().PostToolUse).toEqual(['after']);
    expect(claude.sort()).toEqual(['./check.sh', ...theirs]);
  });
});

describe('a tool without any hook left', () => {
  it.each(CASES.filter(({ tool }) => tool.record !== LOCK))(
    'empties canonical when the $id file is still there in $scope scope',
    async ({ id, scope, file }) => {
      setUp(scope, [id], canonical);
      await generate(scope);
      project.write(file, JSON.stringify(id === 'factory-droid' ? {} : { hooks: {} }));
      await importFrom(id, scope);
      expect(commands()).toEqual({});
    },
  );

  // Generated files are often not in git, so a fresh clone looks the same.
  it.each(CASES)(
    'changes nothing when the $id hook files are missing in $scope scope',
    async ({ id, scope, file }) => {
      setUp(scope, [id], canonical);
      await generate(scope);
      const before = project.read(HOOKS);
      const folder = ['kiro', 'cline'].includes(id) ? join(file, '..') : file;
      rmSync(join(project.root(), folder), { recursive: true });
      await importFrom(id, scope);
      expect(existsSync(join(project.root(), file))).toBe(false);
      expect(project.read(HOOKS)).toBe(before);
    },
  );
});

describe('a file nobody can read', () => {
  it.each([
    ['factory-droid', '.factory/hooks.json', '{ broken'],
    ['trae', '.trae/hooks.json', '{ broken'],
    ['deepagents-cli', '.deepagents/hooks.json', '{ broken'],
    ['deepagents-cli', '.deepagents/hooks.json', '{"hooks":{"PreToolUse":{}}}'],
    ['kiro', '.kiro/hooks/pre-tool-use-1.json', '{ broken'],
    ['cline', '.cline/hooks/PreToolUse.cjs', 'process.exit(0);\n'],
  ])('says nothing about the hooks %s had in %s', async (id, file, content) => {
    setUp('project', [id], canonical);
    await generate('project');
    project.write(file, content);
    await importFrom(id, 'project');
    expect(commands().PreToolUse).toEqual(['guard', 'other']);
  });
});
