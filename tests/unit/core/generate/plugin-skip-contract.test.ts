/**
 * The skip contract for third-party descriptors: a plugin that refuses to write
 * one output gets the same treatment as a builtin.
 */

import { afterEach, describe, expect, it } from 'vitest';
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
import type { ValidatedConfig } from '../../../../src/config/core/schema.js';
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
