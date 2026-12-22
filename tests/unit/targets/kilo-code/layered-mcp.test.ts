import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../../../src/utils/output/logger.js';
import type { ImportResult } from '../../../../src/core/types.js';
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
    layer('kilo.json', {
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
    layer('opencode.json', {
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

  it('reads a V2 `mcp.servers` block, where generate also writes', async () => {
    layer('kilo.jsonc', { timeout: 5, servers: { nested: local } });
    await importKiloMcp(project.root(), [], 'project');
    expect(servers()).toEqual({
      nested: { type: 'stdio', command: 'node', args: ['first.js'], env: { A: 'one', B: 'old' } },
    });
  });

  // packages/opencode/src/config in Kilo-Org/kilocode: `opencode.*` is merged after `kilo.*`.
  it.each([
    [
      'project',
      [
        'kilo.json',
        'kilo.jsonc',
        'opencode.json',
        'opencode.jsonc',
        '.kilocode/kilo.jsonc',
        '.kilocode/kilo.json',
        '.kilocode/opencode.jsonc',
        '.kilocode/opencode.json',
        '.kilo/kilo.jsonc',
        '.kilo/kilo.json',
        '.kilo/opencode.jsonc',
        '.kilo/opencode.json',
      ],
    ],
    [
      'global',
      ['config.json', 'kilo.json', 'kilo.jsonc', 'opencode.json', 'opencode.jsonc'].map(
        (file) => `.config/kilo/${file}`,
      ),
    ],
  ] as const)('lets the same file win as Kilo does in %s scope', async (scope, order) => {
    const wins: string[] = [];
    for (const file of order) {
      layer(file, { probe: { type: 'local', command: [file] } });
      await importKiloMcp(project.root(), [], scope);
      wins.push((servers().probe as { command: string }).command);
    }
    expect(wins).toEqual(order);
  });
});

describe('Kilo retired .kilo/mcp.json', () => {
  const project = useTempProject('am-kilo-retired-');
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
  afterEach(() => warn.mockClear());

  const stdio = (command: string): Record<string, unknown> => ({ command, args: [] });
  const imported = (command: string): Record<string, unknown> => ({
    type: 'stdio',
    command,
    args: [],
    env: {},
  });
  const write = (file: string, content: unknown): void =>
    project.write(file, JSON.stringify(content));
  const servers = (): unknown => JSON.parse(project.read('.agentsmesh/mcp.json')).mcpServers;
  async function importMcp(): Promise<string[]> {
    const results: ImportResult[] = [];
    await importKiloMcp(project.root(), results, 'project');
    return results.map(({ fromPath }) =>
      fromPath.slice(project.root().length + 1).replaceAll('\\', '/'),
    );
  }

  it('imports it with a warning when no native file defines `mcp`', async () => {
    write('.kilo/mcp.json', { mcpServers: { old: stdio('old') } });
    write('kilo.jsonc', { permission: { read: 'allow' } });
    expect(await importMcp()).toEqual(['.kilo/mcp.json']);
    expect(servers()).toEqual({ old: imported('old') });
    expect(warn.mock.calls).toEqual([
      [
        'Kilo Code: MCP servers were imported from .kilo/mcp.json, which is a retired file. They now go to the Kilo config file. Delete .kilo/mcp.json after the next generate.',
      ],
    ]);
  });

  it.each(['kilo.jsonc', '.kilo/kilo.json'])(
    'does not bring removed servers back when %s defines `mcp`',
    async (native) => {
      write('.kilo/mcp.json', { mcpServers: { kept: stdio('old'), removed: stdio('old') } });
      write(native, { mcp: { kept: { type: 'local', command: ['new'] } } });
      expect(await importMcp()).toEqual([native]);
      expect(servers()).toEqual({ kept: imported('new') });
      expect(warn.mock.calls).toEqual([
        [
          'Kilo Code: .kilo/mcp.json is a retired file and was not imported, because the Kilo config file defines MCP servers. Kilo still starts these servers from it: removed. Delete .kilo/mcp.json, or move them to .agentsmesh/mcp.json.',
        ],
      ]);
    },
  );

  it('still imports it when only OpenCode files define `mcp`', async () => {
    write('.kilo/mcp.json', { mcpServers: { old: stdio('old'), both: stdio('old') } });
    write('opencode.json', { mcp: { both: { type: 'local', command: ['new'] } } });
    expect(await importMcp()).toEqual(['.kilo/mcp.json', 'opencode.json']);
    expect(servers()).toEqual({ old: imported('old'), both: imported('new') });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when the retired file adds nothing', async () => {
    write('.kilo/mcp.json', {
      mcpServers: { kept: stdio('old'), off: { ...stdio('x'), disabled: true } },
    });
    write('kilo.jsonc', { mcp: { kept: { type: 'local', command: ['new'] } } });
    expect(await importMcp()).toEqual(['kilo.jsonc']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('never re-enables an older server the retired file switched off', async () => {
    write('.kilocode/mcp.json', { mcpServers: { off: stdio('older'), on: stdio('older') } });
    write('.kilo/mcp.json', { mcpServers: { off: { ...stdio('old'), disabled: true } } });
    write('kilo.jsonc', { mcp: {} });
    expect(await importMcp()).toEqual(['.kilocode/mcp.json']);
    expect(servers()).toEqual({ on: imported('older') });
  });
});
