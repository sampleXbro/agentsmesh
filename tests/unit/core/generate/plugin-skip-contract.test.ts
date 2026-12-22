/**
 * The skip contract for third-party descriptors: a plugin that refuses to write
 * one output gets the same treatment as a builtin.
 */

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runGenerate } from '../../../../src/cli/commands/generate.js';
import { configSchema, type ValidatedConfig } from '../../../../src/config/core/schema.js';
import { generate } from '../../../../src/core/generate/engine.js';
import { generateHooksFeature } from '../../../../src/core/generate/optional-features.js';
import type { GenerateResult } from '../../../../src/core/result-types.js';
import {
  registerTargetDescriptor,
  resetRegistry,
} from '../../../../src/targets/catalog/registry.js';
import type {
  TargetDescriptor,
  TargetLayoutScope,
} from '../../../../src/targets/catalog/target-descriptor.js';
import { makeCanonical } from '../../targets/canonical-factory.js';

const ID = 'skip-probe-plugin';
const CAPABILITIES = {
  rules: 'native',
  additionalRules: 'none',
  commands: 'none',
  agents: 'none',
  skills: 'none',
  mcp: 'none',
  hooks: 'native',
  ignore: 'none',
  permissions: 'none',
};
const PATHS = {
  rulePath: () => '.probe/rules/root.md',
  commandPath: () => null,
  agentPath: () => null,
};

function descriptor(seenScopes: TargetLayoutScope[]): TargetDescriptor {
  return {
    id: ID,
    metadata: {
      displayName: ID,
      category: 'cli',
      officialUrl: 'https://example.test/skip',
      shortDescription: 'Skip contract probe',
    },
    generators: {
      name: ID,
      generateRules: () => [],
      generateHooks: () => [
        { path: '.probe/hooks.sh', content: 'generated' },
        { path: '.probe/project-only.sh', content: 'generated' },
      ],
      importFrom: async () => [],
    },
    capabilities: CAPABILITIES,
    globalSupport: {
      capabilities: CAPABILITIES,
      detectionPaths: ['.config/probe'],
      layout: {
        paths: PATHS,
        rewriteGeneratedPath: (path: string) =>
          path.includes('project-only') ? null : path.replace('.probe/', '.config/probe/'),
      },
    },
    postProcessHookOutputs: async (
      _root: string,
      _canonical: unknown,
      outputs: readonly { path: string; content: string }[],
      scope: TargetLayoutScope,
    ) => {
      seenScopes.push(scope);
      return outputs.map((out) => ({ ...out, content: 'theirs', skipReason: 'edited by hand' }));
    },
    emptyImportMessage: 'No probe files.',
    lintRules: null,
    project: { paths: PATHS },
    buildImportPaths: async () => {},
    detectionPaths: ['.probe'],
  } as unknown as TargetDescriptor;
}

const config = {
  version: 1,
  targets: [],
  pluginTargets: [ID],
  features: ['hooks'],
  extends: [],
  overrides: {},
  collaboration: { strategy: 'merge', lock_features: [] },
} as unknown as ValidatedConfig;

async function run(scope: TargetLayoutScope): Promise<GenerateResult[]> {
  const results: GenerateResult[] = [];
  const canonical = makeCanonical({ hooks: { Stop: [{ matcher: '*', command: 'x' }] } });
  await generateHooksFeature(results, [ID], canonical, '/nonexistent-probe', scope, config);
  return results;
}

function skip(path: string): GenerateResult {
  return {
    target: ID,
    path,
    content: 'theirs',
    status: 'skipped',
    skipReason: 'edited by hand',
  };
}

afterEach(() => resetRegistry());

describe('postProcessHookOutputs skips from a registered plugin', () => {
  it('keeps project paths and passes the scope', async () => {
    const scopes: TargetLayoutScope[] = [];
    registerTargetDescriptor(descriptor(scopes));
    expect(await run('project')).toEqual([skip('.probe/hooks.sh'), skip('.probe/project-only.sh')]);
    expect(scopes).toEqual(['project']);
  });

  it('rewrites the path for global scope and drops outputs that scope does not emit', async () => {
    const scopes: TargetLayoutScope[] = [];
    registerTargetDescriptor(descriptor(scopes));
    expect(await run('global')).toEqual([skip('.config/probe/hooks.sh')]);
    expect(scopes).toEqual(['global']);
  });
});

it('a skip next to a written permissions result for the same path does not throw', async () => {
  const path = '.probe/settings.json';
  const probe = descriptor([]);
  registerTargetDescriptor({
    ...probe,
    generators: {
      ...probe.generators,
      generatePermissions: () => [{ path, content: '{"allow":["Read"]}' }],
      generateHooks: () => [{ path, content: '{"hooks":{}}' }],
    },
    capabilities: { ...probe.capabilities, permissions: 'native' },
  });
  const results = await generate({
    config: configSchema.parse({
      version: 1,
      targets: [],
      pluginTargets: [ID],
      features: ['permissions', 'hooks'],
    }),
    canonical: makeCanonical({
      permissions: { allow: ['Read'] },
      hooks: { Stop: [{ matcher: '*', command: 'x' }] },
    }),
    projectRoot: '/nonexistent-probe',
  });
  expect(results).toEqual([
    { target: ID, path, content: '{"allow":["Read"]}', status: 'created' },
    skip(path),
  ]);
});

describe('the rich-plugin fixture', () => {
  const FIXTURE = join(process.cwd(), 'tests/fixtures/plugins/rich-plugin');
  const RICH = 'rich-plugin';
  const WRAPPER = '.rich/hooks.wrapper.sh';
  const EXTRAS = '.rich/project-extras.json';
  const INFO = '.rich/scope-info.txt';
  const canonical = makeCanonical({ hooks: { Stop: [{ matcher: '*', command: 'x' }] } });
  let root: string;

  const wrapper = (scope: TargetLayoutScope): string =>
    `#!/bin/sh\n# auto-generated hook wrapper (${scope})\nexec "$@"\n`;
  const extras = JSON.stringify({ scope: 'project', events: ['Stop'] }, null, 2);
  const info = 'scope=global\nfeatures=rules,hooks';

  function write(rel: string, content: string): void {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  const read = (rel: string): string => readFileSync(join(root, rel), 'utf8');

  function generated(scope: TargetLayoutScope): Promise<GenerateResult[]> {
    const config = configSchema.parse({
      version: 1,
      targets: [],
      pluginTargets: [RICH],
      features: ['rules', 'hooks'],
    });
    return generate({ config, canonical, projectRoot: root, scope });
  }

  function skippedResult(path: string, content: string, skipReason: string): GenerateResult {
    return { target: RICH, path, content, status: 'skipped', skipReason };
  }

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'am-plugin-skip-'));
    const mod = (await import(pathToFileURL(join(FIXTURE, 'index.js')).href)) as {
      descriptor: TargetDescriptor;
    };
    registerTargetDescriptor(mod.descriptor);
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('runs projectScopeExtras, not the global hook, in project scope', async () => {
    const results = await generated('project');
    expect(results.map((r) => r.path)).toEqual([
      '.rich/hooks.json',
      WRAPPER,
      EXTRAS,
      '.rich/settings.json',
    ]);
    expect(results[1]?.content).toBe(wrapper('project'));
    expect(results[2]).toEqual({
      target: RICH,
      path: EXTRAS,
      content: extras,
      status: 'created',
    });
  });

  it('runs only globalSupport.scopeExtras in global scope', async () => {
    const results = await generated('global');
    expect(results.map((r) => r.path)).toEqual([
      '.rich/hooks.json',
      WRAPPER,
      INFO,
      '.rich/settings.json',
    ]);
    expect(results[1]?.content).toBe(wrapper('global'));
    expect(results[2]).toEqual({ target: RICH, path: INFO, content: info, status: 'created' });
  });

  it('reports a skip from postProcessHookOutputs and from projectScopeExtras', async () => {
    write(WRAPPER, '#!/bin/sh\n# mine\n');
    write(EXTRAS, '{"lock":true}');
    const results = await generated('project');
    expect(results.filter((r) => r.status === 'skipped')).toEqual([
      skippedResult(WRAPPER, wrapper('project'), 'the wrapper was replaced by hand'),
      skippedResult(EXTRAS, extras, 'the file sets "lock": true'),
    ]);
    expect(results.filter((r) => r.status !== 'skipped').map((r) => r.path)).toEqual([
      '.rich/hooks.json',
      '.rich/settings.json',
    ]);
  });

  it('reports a skip from globalSupport.scopeExtras', async () => {
    write(INFO, 'my notes');
    const results = await generated('global');
    expect(results.filter((r) => r.status === 'skipped')).toEqual([
      skippedResult(INFO, info, 'the plugin did not write this file'),
    ]);
  });

  it('a full run keeps skipped files and what it wrote beside them, and check fails', async () => {
    resetRegistry();
    cpSync(FIXTURE, join(root, 'plugin'), { recursive: true });
    const source = pathToFileURL(join(root, 'plugin/index.js')).href;
    write(
      'agentsmesh.yaml',
      `version: 1\ntargets: []\nfeatures: [hooks]\nplugins:\n  - id: ${RICH}\n    source: ${source}\npluginTargets: [${RICH}]\n`,
    );
    write('.agentsmesh/hooks.yaml', 'Stop:\n  - matcher: "*"\n    command: x\n');
    const run = (flags: Record<string, boolean> = {}): ReturnType<typeof runGenerate> =>
      runGenerate(flags, root, { printMatrix: false });
    expect((await run()).data.skipped).toBeUndefined();
    expect((await run({ check: true })).exitCode).toBe(0);
    const hooks = read('.rich/hooks.json');
    const settings = read('.rich/settings.json');

    write(WRAPPER, '#!/bin/sh\n# mine\n');
    write(EXTRAS, '{"lock":true}');
    const second = await run();

    expect(second.exitCode).toBe(0);
    expect(second.data.files.map((file) => file.path)).toEqual([
      '.rich/hooks.json',
      '.rich/settings.json',
    ]);
    expect(second.data.skipped).toEqual([
      { path: WRAPPER, target: RICH, reason: 'the wrapper was replaced by hand' },
      { path: EXTRAS, target: RICH, reason: 'the file sets "lock": true' },
    ]);
    expect(read(WRAPPER)).toBe('#!/bin/sh\n# mine\n');
    expect(read(EXTRAS)).toBe('{"lock":true}');
    expect(read('.rich/hooks.json')).toBe(hooks);
    expect(read('.rich/settings.json')).toBe(settings);
    expect((await run({ check: true })).exitCode).toBe(1);
  });
});
