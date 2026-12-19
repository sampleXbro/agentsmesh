import { describe, expect, it } from 'vitest';
import { importKiloMcp } from '../../../../src/targets/kilo-code/global-mcp-import.js';
import { useTempProject } from '../../../helpers/temp-project.js';

describe('Kilo layered MCP import', () => {
  const project = useTempProject('am-kilo-layers-');
  const local = {
    type: 'local',
    command: ['node', 'first.js'],
    environment: { A: 'one', B: 'old' },
  };
  const remote = {
    type: 'remote',
    url: 'https://one.example.test/mcp',
    headers: { A: 'one', B: 'old' },
  };
  function layer(file: string, mcp: Record<string, unknown>): void {
    project.write(file, JSON.stringify({ mcp }));
  }
  function servers(): Record<string, unknown> {
    return JSON.parse(project.read('.agentsmesh/mcp.json')).mcpServers;
  }

  it.each([
    ['project', 'opencode.json', '.kilo/kilo.json'],
    ['global', '.config/kilo/config.json', '.config/kilo/kilo.jsonc'],
  ] as const)(
    'merges only the named keys of the same recipients in %s scope',
    async (scope, low, high) => {
      layer(low, {
        local,
        remote,
        cleared: remote,
        filtered: local,
        off: { ...local, enabled: false },
      });
      layer(high, {
        local: { command: [...local.command], environment: { B: 'new', C: 'three' } },
        remote: { url: remote.url, headers: { B: 'new', C: 'three' } },
        cleared: { headers: null },
        filtered: { environment: { B: null } },
        off: { command: ['node', 'replacement.js'] },
      });
      await importKiloMcp(project.root(), [], scope);
      expect(servers()).toEqual({
        local: {
          type: 'stdio',
          command: 'node',
          args: ['first.js'],
          env: { A: 'one', B: 'new', C: 'three' },
        },
        remote: {
          type: 'url',
          url: remote.url,
          headers: { A: 'one', B: 'new', C: 'three' },
          env: {},
        },
        cleared: { type: 'url', url: remote.url, headers: {}, env: {} },
        filtered: { type: 'stdio', command: 'node', args: ['first.js'], env: { A: 'one' } },
      });
    },
  );
  it('does not reuse headers, environment, or settings after a URL, command, or transport changes', async () => {
    layer('opencode.json', {
      url: { ...remote, description: 'old' },
      command: local,
      roundtrip: remote,
      toLocal: remote,
      toRemote: local,
      missingUrl: local,
      disabled: { ...remote, disabled: true },
      revived: local,
      removed: local,
    });
    layer('kilo.json', {
      url: { url: 'https://two.example.test/mcp' },
      command: { command: ['node', 'second.js'], environment: { NEW: 'ok' } },
      roundtrip: local,
      toLocal: { type: 'local', command: ['demo'] },
      toRemote: { type: 'remote', url: remote.url },
      missingUrl: { type: 'remote' },
      disabled: { url: 'https://two.example.test/mcp' },
      revived: null,
      removed: null,
    });
    layer('.kilo/kilo.json', {
      roundtrip: { type: 'remote', url: remote.url },
      revived: { type: 'local', command: local.command },
      removed: { environment: { C: 'three' } },
    });
    await importKiloMcp(project.root(), [], 'project');
    expect(servers()).toEqual({
      url: { type: 'url', url: 'https://two.example.test/mcp', headers: {}, env: {} },
      command: { type: 'stdio', command: 'node', args: ['second.js'], env: { NEW: 'ok' } },
      roundtrip: { type: 'url', url: remote.url, headers: {}, env: {} },
      toLocal: { type: 'stdio', command: 'demo', args: [], env: {} },
      toRemote: { type: 'url', url: remote.url, headers: {}, env: {} },
      revived: { type: 'stdio', command: 'node', args: ['first.js'], env: {} },
    });
  });
});
