/** A plugin gets the same reports as a builtin for a shared file it could not merge or only cleaned. */

import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildOutputChecksums } from '../../../../src/config/core/lock-outputs.js';
import { configSchema } from '../../../../src/config/core/schema.js';
import { generate } from '../../../../src/core/generate/engine.js';
import type { CanonicalFiles, GenerateResult } from '../../../../src/core/types.js';
import {
  registerTargetDescriptor,
  resetRegistry,
} from '../../../../src/targets/catalog/registry.js';
import type { TargetDescriptor } from '../../../../src/targets/catalog/target-descriptor.js';
import { useTempProject } from '../../../helpers/temp-project.js';
import { makeCanonical } from '../../targets/canonical-factory.js';

const FILE = '.rich/mcp.json';
const project = useTempProject('am-plugin-left-alone-');
afterEach(() => resetRegistry());

async function register(overrides: Partial<TargetDescriptor> = {}): Promise<void> {
  const file = join(process.cwd(), 'tests/fixtures/plugins/rich-plugin/index.js');
  const { descriptor } = (await import(pathToFileURL(file).href)) as {
    descriptor: TargetDescriptor;
  };
  registerTargetDescriptor({ ...descriptor, ...overrides });
}

async function run(mcp: CanonicalFiles['mcp']): Promise<GenerateResult[]> {
  const config = configSchema.parse({
    version: 1,
    targets: [],
    pluginTargets: ['rich-plugin'],
    features: ['mcp'],
  });
  const canonical = makeCanonical({ mcp });
  const results = await generate({ config, canonical, projectRoot: project.root() });
  return results.filter(({ path }) => path === FILE);
}

describe('a registered plugin', () => {
  it('has its unreadable shared file reported as skipped', async () => {
    await register();
    project.write(FILE, '{ "mcpServers": ');
    const docs = { type: 'stdio', command: 'docs', args: [], env: {} };

    expect(await run({ mcpServers: { docs } })).toEqual([
      {
        target: 'rich-plugin',
        path: FILE,
        content: '',
        status: 'skipped',
        skipReason: `${FILE} is not valid JSON, so agentsmesh left it as it is. Fix it, then generate again.`,
      },
    ]);
  });

  it('can write a file once without the lock listing it as an output', async () => {
    await register({
      projectScopeExtras: async () => [
        { target: 'rich-plugin', path: FILE, content: '{}', status: 'updated', isCleanup: true },
      ],
    });
    project.write(FILE, '{ "theme": "dark" }');

    const results = await run(null);

    expect(results.map(({ isCleanup }) => isCleanup)).toEqual([true]);
    expect(buildOutputChecksums(results)).toEqual({});
  });
});
