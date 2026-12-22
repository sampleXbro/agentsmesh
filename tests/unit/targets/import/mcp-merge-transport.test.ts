/** An import must not rename a transport, nor lose what the tool has no place for. */

import { describe, expect, it } from 'vitest';
import type { McpServer } from '../../../../src/core/mcp-types.js';
import {
  importClaudeMcpEntries,
  serializeClaudeMcp,
} from '../../../../src/targets/claude-code/mcp-format.js';
import { writeMcpWithMerge } from '../../../../src/targets/import/mcp-merge.js';
import { useTempProject } from '../../../helpers/temp-project.js';

const project = useTempProject('am-mcp-transport-');
const FILE = '.agentsmesh/mcp.json';
const URL_1 = 'https://mcp.example.com/a';
const URL_2 = 'https://mcp.example.com/b';

function remote(type: string, more: Partial<McpServer> = {}): McpServer {
  return { type, url: URL_1, headers: {}, env: {}, ...more } as McpServer;
}

async function merge(
  canonical: McpServer,
  imported: McpServer,
  options?: { readonly isLossy: boolean },
): Promise<unknown> {
  project.write(FILE, JSON.stringify({ mcpServers: { docs: canonical } }));
  await writeMcpWithMerge(project.root(), FILE, { docs: imported }, options);
  const { mcpServers } = JSON.parse(project.read(FILE)) as { mcpServers: { docs: unknown } };
  return mcpServers.docs;
}

describe('writeMcpWithMerge transport names', () => {
  it.each([
    ['url', 'http'],
    ['http', 'url'],
    ['streamable-http', 'http'],
  ])('keeps canonical %s when the import says %s', async (canonical, imported) => {
    expect(await merge(remote(canonical), remote(imported))).toEqual(remote(canonical));
  });

  it.each([
    ['url', 'sse'],
    ['sse', 'http'],
    ['ws', 'http'],
    ['http', 'ws'],
  ])('takes the change from %s to %s', async (canonical, imported) => {
    expect(await merge(remote(canonical), remote(imported))).toEqual(remote(imported));
  });

  it('takes a server that is no longer remote', async () => {
    const local = { type: 'stdio', command: 'docs', args: [], env: {} };
    expect(await merge(remote('url'), local)).toEqual(local);
  });

  it('drops a description that the tool no longer has', async () => {
    expect(await merge(remote('http', { description: 'Docs' }), remote('http'))).toEqual(
      remote('http'),
    );
  });
});

describe('writeMcpWithMerge from a tool that cannot hold everything', () => {
  const isLossy = { isLossy: true };

  it('keeps the canonical description and sse', async () => {
    const canonical = remote('sse', { description: 'Docs' });
    expect(await merge(canonical, remote('url'), isLossy)).toEqual(canonical);
  });

  it('does not keep sse for another address', async () => {
    const moved = { ...remote('url'), url: URL_2 };
    expect(await merge(remote('sse'), moved, isLossy)).toEqual(moved);
  });

  it('prefers a description the tool does have', async () => {
    const imported = remote('url', { description: 'New' });
    expect(await merge(remote('url', { description: 'Old' }), imported, isLossy)).toEqual(imported);
  });
});

describe('importClaudeMcpEntries transport names', () => {
  it.each([
    [undefined, 'http'],
    ['http', 'http'],
    ['streamable-http', 'http'],
    ['streamable_http', 'http'],
    ['url', 'url'],
    ['sse', 'sse'],
    ['ws', 'ws'],
  ])('reads %s as %s', (type, expected) => {
    expect(importClaudeMcpEntries({ docs: { type, url: URL_1 } })).toEqual({
      docs: { type: expected, url: URL_1, headers: {}, env: {} },
    });
  });
});

describe('serializeClaudeMcp transport names', () => {
  it.each([
    ['url', 'http'],
    ['http', 'http'],
    ['sse', 'sse'],
    ['ws', 'ws'],
  ])('writes %s as %s', (type, expected) => {
    const text = serializeClaudeMcp({ mcpServers: { docs: remote(type) } });
    expect(JSON.parse(text)).toEqual({
      mcpServers: { docs: { type: expected, url: URL_1, headers: {} } },
    });
  });
});
