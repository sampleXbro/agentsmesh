/**
 * Kilo merges config files from many places and a higher one wins, so settings
 * must go to the file the user already has, not always to root `kilo.jsonc`.
 */
import { describe, expect, it } from 'vitest';
import { parse as parseJsonc } from 'jsonc-parser';
import { generate } from '../../../../src/core/generate/engine.js';
import type { CanonicalFiles, GenerateResult } from '../../../../src/core/types.js';
import { configSchema } from '../../../../src/config/core/schema.js';
import type { TargetLayoutScope } from '../../../../src/targets/catalog/target-descriptor.js';
import type { OwnedEntriesByPath } from '../../../../src/core/generate/keyed-entry-ownership.js';
import { descriptor } from '../../../../src/targets/kilo-code/index.js';
import {
  kiloConfigLayers,
  kiloConfigPaths,
} from '../../../../src/targets/kilo-code/config-paths.js';
import { useTempProject } from '../../../helpers/temp-project.js';

const project = useTempProject('am-kilo-config-location-');

const PROJECT_PATHS = [
  'kilo.jsonc',
  'kilo.json',
  '.kilocode/kilo.jsonc',
  '.kilocode/kilo.json',
  '.kilocode/opencode.jsonc',
  '.kilocode/opencode.json',
  '.kilo/kilo.jsonc',
  '.kilo/kilo.json',
  '.kilo/opencode.jsonc',
  '.kilo/opencode.json',
];
const GLOBAL_PATHS = [
  '.config/kilo/kilo.jsonc',
  '.config/kilo/config.json',
  '.config/kilo/kilo.json',
  '.config/kilo/opencode.json',
  '.config/kilo/opencode.jsonc',
];
const EVERY_PATH = [
  ...PROJECT_PATHS.map((path) => ['project', path] as const),
  ...GLOBAL_PATHS.map((path) => ['global', path] as const),
];

const CANONICAL: CanonicalFiles = {
  rules: [
    {
      source: '/p/.agentsmesh/rules/ts.md',
      root: false,
      targets: [],
      description: '',
      globs: [],
      body: 'Use TS.',
    },
  ],
  commands: [],
  agents: [],
  skills: [],
  mcp: {
    mcpServers: {
      ours: { type: 'stdio', command: 'node', args: ['ours.js'], env: {} },
      off: { type: 'stdio', command: 'node', args: ['off.js'], env: {} },
    },
  },
  permissions: { allow: ['read'], ask: [], deny: ['bash'] },
  hooks: null,
  ignore: [],
};
const NO_SETTINGS: CanonicalFiles = { ...CANONICAL, rules: [], mcp: null, permissions: null };

const USER_CONFIG = `{
  // my model
  "model": "anthropic/claude",
  "permission": {
    // asked on purpose
    "webfetch": "ask",
  },
  "instructions": ["docs/mine.md"], // mine
  "mcp": {
    // slow, so switched off
    "off": { "type": "local", "command": ["old"], "enabled": false, "timeout": 9 },
    "mine": { "type": "remote", "url": "https://mine.example.test" },
  },
}`;
const COMMENTS = ['// my model', '// asked on purpose', '// mine', '// slow, so switched off'];

async function run(
  scope: TargetLayoutScope,
  canonical: CanonicalFiles = CANONICAL,
  ownedEntries?: OwnedEntriesByPath,
  targets: readonly string[] = ['kilo-code'],
): Promise<GenerateResult[]> {
  const config = configSchema.parse({
    version: 1,
    targets: [...targets],
    features: ['rules', 'mcp', 'permissions'],
  });
  const results = await generate({
    config,
    canonical,
    projectRoot: project.root(),
    scope,
    ownedEntries,
  });
  for (const { path, content, status } of results) {
    if (status !== 'skipped') project.write(path, content);
  }
  return results;
}

const configsIn = (results: readonly GenerateResult[]): string[] =>
  results
    .map(({ path }) => path)
    .filter((path) => /\.jsonc?$/.test(path))
    .sort();

describe('Kilo config paths', () => {
  it('lists every file agentsmesh may write, the default first', () => {
    expect(kiloConfigPaths('project')).toEqual(PROJECT_PATHS);
    expect(kiloConfigPaths('global')).toEqual(GLOBAL_PATHS);
  });

  it('reads the root OpenCode files too, but never writes them', () => {
    const readOnly = (scope: TargetLayoutScope): string[] =>
      kiloConfigLayers(scope).filter((path) => !kiloConfigPaths(scope).includes(path));
    expect(readOnly('project')).toEqual(['opencode.json', 'opencode.jsonc']);
    expect(readOnly('global')).toEqual([]);
  });

  it('claims and detects each of them in its scope', () => {
    expect(descriptor.project.managedOutputs?.coOwnedFiles).toEqual([
      ...PROJECT_PATHS,
      '.kilo/mcp.json',
    ]);
    expect(descriptor.globalSupport.layout.managedOutputs?.coOwnedFiles).toEqual(GLOBAL_PATHS);
    expect(descriptor.detectionPaths).toEqual(expect.arrayContaining(PROJECT_PATHS));
    expect(new Set(descriptor.detectionPaths).size).toBe(descriptor.detectionPaths.length);
    expect(descriptor.globalSupport.detectionPaths).toEqual(expect.arrayContaining(GLOBAL_PATHS));
  });
});

describe('Kilo config output', () => {
  it.each([
    ['project', 'kilo.jsonc', {}],
    ['global', '.config/kilo/kilo.jsonc', { instructions: ['rules/*.md'] }],
  ] as const)('starts with the default file in an empty %s root', async (scope, path, extra) => {
    const results = await run(scope);
    expect(configsIn(results)).toEqual([path]);
    expect(JSON.parse(project.read(path))).toEqual({
      ...extra,
      mcp: {
        ours: { type: 'local', command: ['node', 'ours.js'] },
        off: { type: 'local', command: ['node', 'off.js'] },
      },
      permission: { read: 'allow', bash: 'deny' },
    });
    expect((await run(scope)).filter((r) => r.path === path).map((r) => r.status)).toEqual([
      'unchanged',
    ]);
  });

  it.each(EVERY_PATH)(
    '%s: updates the existing %s and keeps what the user wrote',
    async (scope, path) => {
      project.write(path, USER_CONFIG);
      const results = await run(scope);
      expect(configsIn(results)).toEqual([path]);
      const text = project.read(path);
      expect(COMMENTS.filter((comment) => !text.includes(comment))).toEqual([]);
      expect(parseJsonc(text)).toEqual({
        model: 'anthropic/claude',
        permission: { webfetch: 'ask', read: 'allow', bash: 'deny' },
        instructions: scope === 'global' ? ['docs/mine.md', 'rules/*.md'] : ['docs/mine.md'],
        mcp: {
          off: { type: 'local', command: ['node', 'off.js'], enabled: false, timeout: 9 },
          mine: { type: 'remote', url: 'https://mine.example.test' },
          ours: { type: 'local', command: ['node', 'ours.js'] },
        },
      });
      expect(results.find((r) => r.path === path)?.ownedEntries).toEqual({
        mcp: ['off', 'ours'],
        permission: ['bash', 'read'],
      });
    },
  );

  it.each(EVERY_PATH)('%s: takes only its own entries back out of %s', async (scope, path) => {
    project.write(path, USER_CONFIG);
    const [first] = (await run(scope)).filter((r) => r.path === path);
    await run(scope, NO_SETTINGS, { [path]: first!.ownedEntries! });
    const text = project.read(path);
    expect(COMMENTS.filter((comment) => !text.includes(comment))).toEqual([]);
    const after = parseJsonc(text) as Record<string, unknown>;
    expect(after.permission).toEqual({ webfetch: 'ask' });
    expect(after.mcp).toEqual({
      off: { type: 'local', command: ['node', 'off.js'], enabled: false, timeout: 9 },
      mine: { type: 'remote', url: 'https://mine.example.test' },
    });
  });

  it.each([
    ['project', ['kilo.jsonc', '.kilo/kilo.jsonc']],
    ['global', ['.config/kilo/kilo.jsonc', '.config/kilo/kilo.json']],
  ] as const)(
    'skips every config file when there are several in %s scope',
    async (scope, paths) => {
      for (const path of paths) project.write(path, USER_CONFIG);
      const skipReason = `Kilo Code has several config files: ${paths.join(', ')}. Keep one, then generate again.`;
      expect((await run(scope)).filter((r) => paths.some((path) => path === r.path))).toEqual(
        paths.map((path) => ({
          target: 'kilo-code',
          path,
          content: '',
          status: 'skipped',
          skipReason,
        })),
      );
      expect(paths.map((path) => project.read(path))).toEqual([USER_CONFIG, USER_CONFIG]);
    },
  );

  it('keeps working next to the OpenCode target, run after run', async () => {
    const both = ['kilo-code', 'opencode'];
    for (let round = 0; round < 2; round++) {
      const results = await run('project', CANONICAL, undefined, both);
      expect(configsIn(results)).toEqual(['kilo.jsonc', 'opencode.json']);
      expect(results.filter((r) => r.status === 'skipped')).toEqual([]);
    }
  });
});
