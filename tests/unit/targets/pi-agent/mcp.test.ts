import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { configSchema } from '../../../../src/config/core/schema.js';
import { generate } from '../../../../src/core/generate/engine.js';
import { getTargetCapabilities } from '../../../../src/targets/catalog/builtin-targets.js';
import { importFromPiAgent } from '../../../../src/targets/pi-agent/importer.js';
import type { CanonicalFiles } from '../../../../src/core/types.js';

let root = '';
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

const canonical: CanonicalFiles = {
  rules: [],
  commands: [],
  agents: [],
  skills: [],
  ignore: [],
  hooks: null,
  permissions: null,
  mcp: {
    mcpServers: {
      repo: { type: 'stdio', command: 'node', args: ['--version'], env: { EXAMPLE: 'value' } },
      http: {
        type: 'http',
        url: 'https://example.test/mcp',
        headers: { 'X-Example': 'test' },
        env: {},
      },
      obsolete: { type: 'sse', url: 'https://example.test/sse', headers: {}, env: {} },
    },
  },
};

describe.each([
  ['project', '.pi/mcp.json'],
  ['global', '.pi/agent/mcp.json'],
] as const)('Pi MCP (%s)', (scope, file) => {
  it('writes and reads both supported transports, preserves disabled native entries, and does not emit SSE', async () => {
    root = await mkdtemp(join(tmpdir(), 'am-pi-mcp-'));
    const outputPath = join(root, file);
    await mkdir(dirname(outputPath), { recursive: true });
    const nativeOwn = {
      url: 'https://example.test/native',
      enabled: false,
      oauth: { clientName: 'user' },
    };
    await writeFile(outputPath, JSON.stringify({ mcpServers: { nativeOwn } }));
    const config = configSchema.parse({ version: 1, targets: ['pi-agent'], features: ['mcp'] });
    const [output] = await generate({ canonical, config, projectRoot: root, scope });
    expect(output?.path).toBe(file);
    expect(getTargetCapabilities('pi-agent', scope)?.mcp.level).toBe('native');
    const configJson = JSON.parse(output!.content);
    expect(configJson.mcpServers.repo).toEqual({
      command: 'node',
      args: ['--version'],
      env: { EXAMPLE: 'value' },
    });
    expect(configJson.mcpServers.http).toEqual({
      url: 'https://example.test/mcp',
      headers: { 'X-Example': 'test' },
    });
    expect(configJson.mcpServers.nativeOwn).toEqual(nativeOwn);
    expect(configJson.mcpServers).not.toHaveProperty('obsolete');
    await writeFile(outputPath, output!.content);
    await importFromPiAgent(root, { scope });
    const imported = JSON.parse(await readFile(join(root, '.agentsmesh/mcp.json'), 'utf8'));
    expect(imported.mcpServers).toEqual({
      repo: canonical.mcp!.mcpServers.repo,
      http: canonical.mcp!.mcpServers.http,
    });
  });
});
