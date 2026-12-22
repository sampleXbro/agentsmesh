/** Which scope-extras hook `generate` runs, proven with a registered plugin. */

import { afterEach, describe, expect, it } from 'vitest';
import { configSchema } from '../../../src/config/core/schema.js';
import { generate } from '../../../src/core/generate/engine.js';
import type { GenerateResult } from '../../../src/core/types.js';
import { registerTargetDescriptor, resetRegistry } from '../../../src/targets/catalog/registry.js';
import type {
  ScopeExtrasFn,
  TargetDescriptor,
  TargetLayoutScope,
} from '../../../src/targets/catalog/target-descriptor.js';
import { makeCanonical } from '../targets/canonical-factory.js';

const ID = 'extras-probe-plugin';
const CAPABILITIES = {
  rules: 'native',
  additionalRules: 'none',
  commands: 'none',
  agents: 'none',
  skills: 'none',
  mcp: 'none',
  hooks: 'none',
  ignore: 'none',
  permissions: 'none',
};
const PATHS = {
  rulePath: () => '.extras/rules/root.md',
  commandPath: () => null,
  agentPath: () => null,
};

/** Leaves out `target`, as plugins do. */
function hook(name: string): ScopeExtrasFn {
  return async (_canonical, _root, scope, features) => [
    { path: `.extras/${name}`, content: `${scope} ${[...features].join(',')}` } as GenerateResult,
  ];
}

async function run(
  scope: TargetLayoutScope,
  hooks: { project?: ScopeExtrasFn; global?: ScopeExtrasFn },
): Promise<GenerateResult[]> {
  registerTargetDescriptor({
    id: ID,
    metadata: {
      displayName: ID,
      category: 'cli',
      officialUrl: 'https://example.test/extras',
      shortDescription: 'Scope extras probe',
    },
    generators: { name: ID, generateRules: () => [], importFrom: async () => [] },
    capabilities: CAPABILITIES,
    globalSupport: {
      capabilities: CAPABILITIES,
      detectionPaths: ['.extras'],
      layout: { paths: PATHS },
      ...(hooks.global ? { scopeExtras: hooks.global } : {}),
    },
    ...(hooks.project ? { projectScopeExtras: hooks.project } : {}),
    emptyImportMessage: 'No probe files.',
    lintRules: null,
    project: { paths: PATHS },
    buildImportPaths: async () => {},
    detectionPaths: ['.extras'],
  } as unknown as TargetDescriptor);
  const config = configSchema.parse({
    version: 1,
    targets: [],
    pluginTargets: [ID],
    features: ['rules'],
  });
  const canonical = makeCanonical({});
  return generate({ config, canonical, projectRoot: '/nonexistent-extras-probe', scope });
}

const created = (name: string, content: string): GenerateResult => ({
  target: ID,
  path: `.extras/${name}`,
  content,
  status: 'created',
});

afterEach(() => resetRegistry());

describe('scope extras of one target', () => {
  const project = hook('from-project');
  const global = hook('from-global');

  it('runs only projectScopeExtras in project scope when both are set', async () => {
    expect(await run('project', { project, global })).toEqual([
      created('from-project', 'project rules'),
    ]);
  });

  it('runs only globalSupport.scopeExtras in global scope when both are set', async () => {
    expect(await run('global', { project, global })).toEqual([
      created('from-global', 'global rules'),
    ]);
  });

  it('runs globalSupport.scopeExtras in project scope when it is the only one', async () => {
    expect(await run('project', { global })).toEqual([created('from-global', 'project rules')]);
  });

  it('never runs projectScopeExtras in global scope', async () => {
    expect(await run('global', { project })).toEqual([]);
  });
});
