import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AB_MCP } from '../../../../src/core/canonical-paths.js';
import type { CanonicalFiles, ImportResult } from '../../../../src/core/types.js';
import { PI_AGENT_MCP_FILE } from '../../../../src/targets/pi-agent/constants.js';
import {
  generateMcp,
  importPiMcp,
  lintMcp,
  mergePiMcp,
} from '../../../../src/targets/pi-agent/mcp.js';

const canonical: CanonicalFiles = {
  rules: [],
  commands: [],
  agents: [],
  skills: [],
  ignore: [],
  hooks: null,
  permissions: null,
  mcp: null,
};

function payload(mcpServers: Record<string, unknown>): string {
  return JSON.stringify({ mcpServers });
}

describe('Pi MCP migration limitations', () => {
  it('warns about the exact lost transport or field, without warnings for empty config', () => {
    expect(generateMcp(canonical)).toEqual([]);
    expect(lintMcp(canonical)).toEqual([]);
    const mix: CanonicalFiles = {
      ...canonical,
      mcp: {
        mcpServers: {
          legacy: { type: 'sse', url: 'https://example.test/events', env: {}, headers: {} },
          modern: {
            type: 'url',
            url: 'https://example.test/mcp',
            env: { EXAMPLE: 'value' },
            headers: {},
            description: 'Repository information',
          },
        },
      },
    };
    expect(lintMcp(mix).map(({ message }) => message)).toEqual([
      'legacy: Pi does not support legacy SSE. This server is not projected.',
      'modern: Pi HTTP servers do not accept env. Bind variables in headers or use native OAuth.',
    ]);
    expect(JSON.parse(generateMcp(mix)[0]!.content)).toEqual({
      mcpServers: {
        modern: {
          url: 'https://example.test/mcp',
          headers: {},
          description: 'Repository information',
        },
      },
    });
  });

  it('preserves endpoint-specific settings only when the endpoint is unchanged', async () => {
    const stable = { command: 'node', args: ['--version'], enabled: false, cwd: './scripts' };
    const rotated = {
      url: 'https://old.example.test/mcp',
      headers: { Authorization: 'placeholder' },
      oauth: { clientId: 'old' },
      enabled: false,
    };
    const untracked = { url: 'https://notes.example.test/mcp', description: 'Hand-authored' };
    const moved = { command: 'node', args: ['--help'], cwd: './old-cwd' };
    const old = payload({ stable, rotated, untracked, moved });
    const incoming = payload({
      stable: { command: 'node', args: ['--version'] },
      rotated: { url: 'https://new.example.test/mcp' },
      moved: { command: 'node', args: ['--version'] },
    });
    const merged = await mergePiMcp(old, undefined, incoming, PI_AGENT_MCP_FILE);
    expect(JSON.parse(merged!)).toEqual({
      mcpServers: {
        stable,
        rotated: { url: 'https://new.example.test/mcp', enabled: false },
        untracked,
        moved: { command: 'node', args: ['--version'] },
      },
    });
  });

  it('declines unrelated paths, empty input, and malformed native settings', async () => {
    const incoming = payload({ x: { command: 'node' } });
    expect(await mergePiMcp('{}', undefined, incoming, '.pi/settings.json')).toBeNull();
    expect(await mergePiMcp('  ', undefined, incoming, PI_AGENT_MCP_FILE)).toBeNull();
    expect(await mergePiMcp('{', undefined, incoming, PI_AGENT_MCP_FILE)).toBe('{');
    expect(await mergePiMcp('{}', undefined, '{', PI_AGENT_MCP_FILE)).toBe('{}');
  });

  it('does not add disabled, unsupported, or empty entries when importing native config', async () => {
    const root = await mkdtemp(join(tmpdir(), 'am-pi-mcp-import-'));
    try {
      const file = join(root, PI_AGENT_MCP_FILE);
      await mkdir(dirname(file), { recursive: true });
      const results: ImportResult[] = [];
      await importPiMcp(root, 'project', results);
      expect(results).toEqual([]);
      await writeFile(
        file,
        payload({
          disabled: { enabled: false, command: 'node' },
          sse: { type: 'sse', url: 'https://example.test/events' },
          noEndpoint: { command: ' ', url: '' },
        }),
      );
      await importPiMcp(root, 'project', results);
      expect(results).toEqual([]);

      await writeFile(
        file,
        payload({
          fallback: { url: ' ', command: 'node', description: 'Local metadata' },
        }),
      );
      await importPiMcp(root, 'project', results);
      expect(JSON.parse(await readFile(join(root, AB_MCP), 'utf8'))).toEqual({
        mcpServers: {
          fallback: {
            type: 'stdio',
            command: 'node',
            args: [],
            env: {},
            description: 'Local metadata',
          },
        },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
