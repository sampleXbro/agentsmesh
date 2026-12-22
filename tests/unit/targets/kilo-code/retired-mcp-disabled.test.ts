/** A server switched off in the old `.kilo/mcp.json` must not come back on in the new file. */

import { describe, expect, it } from 'vitest';
import { configSchema } from '../../../../src/config/core/schema.js';
import { generate } from '../../../../src/core/generate/engine.js';
import { parseJsoncObject } from '../../../../src/utils/text/jsonc-object.js';
import { useTempProject } from '../../../helpers/temp-project.js';
import { makeCanonical } from '../canonical-factory.js';

const project = useTempProject('am-kilo-off-');
const server = { type: 'stdio', command: 'npx', args: ['a'], env: {} };
const local = { type: 'local', command: ['npx', 'a'] };

async function generatedMcp(scope: 'project' | 'global' = 'project'): Promise<unknown> {
  const results = await generate({
    config: configSchema.parse({ version: 1, targets: ['kilo-code'], features: ['mcp'] }),
    canonical: makeCanonical({ mcp: { mcpServers: { on: server, off: server, off2: server } } }),
    projectRoot: project.root(),
    scope,
  });
  expect(results).toHaveLength(1);
  return parseJsoncObject(results[0]!.content)?.mcp;
}

describe('kilo-code servers switched off in .kilo/mcp.json', () => {
  it('are created switched off', async () => {
    project.write(
      '.kilo/mcp.json',
      JSON.stringify({
        mcpServers: {
          on: server,
          off: { ...server, disabled: true },
          off2: { ...server, enabled: false },
          gone: { ...server, disabled: true },
        },
      }),
    );

    expect(await generatedMcp()).toEqual({
      on: local,
      off: { ...local, enabled: false },
      off2: { ...local, enabled: false },
    });
  });

  it('stay as the user has them in the new file', async () => {
    project.write(
      '.kilo/mcp.json',
      JSON.stringify({ mcpServers: { off: { ...server, disabled: true } } }),
    );
    project.write('kilo.jsonc', JSON.stringify({ mcp: { off: { ...local, enabled: true } } }));

    expect(await generatedMcp()).toEqual({
      off: { ...local, enabled: true },
      on: local,
      off2: local,
    });
  });

  it('do not matter in global scope, where that file was never written', async () => {
    project.write(
      '.kilo/mcp.json',
      JSON.stringify({ mcpServers: { off: { ...server, disabled: true } } }),
    );

    expect(await generatedMcp('global')).toEqual({ on: local, off: local, off2: local });
  });
});
