/** What `runLint` decides from the descriptor: scope, enabled features, copied hook scripts. */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runLint } from '../../../src/core/lint/linter.js';
import type { CanonicalFiles } from '../../../src/core/types.js';
import type { ValidatedConfig } from '../../../src/config/core/schema.js';
import { registerTargetDescriptor, resetRegistry } from '../../../src/targets/catalog/registry.js';
import { TARGET_IDS } from '../../../src/targets/catalog/target-ids.js';
import { descriptor as cline } from '../../../src/targets/cline/index.js';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'am-linter-scope-'));
});
afterEach(() => {
  resetRegistry();
  rmSync(root, { recursive: true, force: true });
});

function config(target: string, features: string[]): ValidatedConfig {
  const isCline = target === 'cline';
  return {
    version: 1,
    targets: isCline ? ['cline'] : [],
    pluginTargets: isCline ? [] : [target],
    features: features as ValidatedConfig['features'],
    extends: [],
    overrides: {},
    collaboration: { strategy: 'merge', lock_features: [] },
  } as unknown as ValidatedConfig;
}

const canonical: CanonicalFiles = {
  rules: [],
  commands: [],
  agents: [],
  skills: [],
  mcp: {
    mcpServers: { docs: { type: 'stdio', command: 'npx', args: [], env: {}, description: '' } },
  } as CanonicalFiles['mcp'],
  permissions: null,
  hooks: null,
  ignore: [],
};

async function messages(
  target: string,
  features: string[],
  scope: 'project' | 'global',
  files = canonical,
): Promise<string[]> {
  const { diagnostics } = await runLint(config(target, features), files, root, undefined, {
    scope,
  });
  return diagnostics.map((diagnostic) => diagnostic.message);
}

describe('runLint scope', () => {
  it.each(['cline', 'cline-plugin'])('uses the capabilities of the scope for %s', async (id) => {
    if (id !== 'cline') registerTargetDescriptor({ ...cline, id, lint: undefined });
    const unsupported = /does not support MCP servers/;
    expect(
      (await messages(id, ['mcp'], 'project')).filter((m) => unsupported.test(m)),
    ).toHaveLength(1);
    expect(await messages(id, ['mcp'], 'global')).toEqual([]);
  });

  it('does not lint agents while the agents feature is off', async () => {
    const agent = {
      source: '.agentsmesh/agents/empty.md',
      name: 'empty',
      description: '',
      tools: [],
      body: '',
    } as unknown as CanonicalFiles['agents'][number];
    const files = { ...canonical, mcp: null, agents: [agent] };
    expect(await messages('cline', ['agents'], 'project', files)).toEqual([
      'Cline does not load an agent with an empty prompt, so it is not written.',
    ]);
    expect(await messages('cline', ['mcp'], 'project', files)).toEqual([]);
  });
});

describe('runLint hook script references', () => {
  const files: CanonicalFiles = {
    ...canonical,
    mcp: null,
    hooks: { PreToolUse: [{ matcher: 'Bash', command: './scripts/check.sh' }] },
  };
  const isScriptWarning = (message: string): boolean =>
    message.includes('agentsmesh does not copy hook scripts');

  it('warns for every built-in target but the one that copies scripts', async () => {
    const everyTarget = { ...config('cline', ['hooks']), targets: [...TARGET_IDS] };
    const { diagnostics } = await runLint(everyTarget, files, root);
    const warned = diagnostics.filter((d) => isScriptWarning(d.message)).map((d) => d.target);
    expect(TARGET_IDS.filter((id) => !warned.includes(id))).toEqual(['copilot']);
  });

  it.each([
    { copiesHookScripts: undefined, warnings: 0 },
    { copiesHookScripts: true, warnings: 0 },
    { copiesHookScripts: false, warnings: 1 },
  ])('reads copiesHookScripts: $copiesHookScripts from a plugin', async (row) => {
    registerTargetDescriptor({
      ...cline,
      id: 'script-plugin',
      lint: undefined,
      postProcessHookOutputs: async (_root, _canonical, outputs) => outputs,
      copiesHookScripts: row.copiesHookScripts,
    });
    const found = await messages('script-plugin', ['hooks'], 'project', files);
    expect(found.filter(isScriptWarning)).toHaveLength(row.warnings);
  });
});
