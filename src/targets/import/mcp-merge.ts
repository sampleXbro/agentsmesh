/**
 * Merge imported MCP servers into the canonical `.agentsmesh/mcp.json` file.
 *
 * Sequential `agentsmesh import --from <target>` runs accumulate servers by name:
 * existing canonical entries are preserved, and the imported set wins on name collision,
 * except for what the import cannot know: see `keepCanonicalDetails`.
 */

import { dirname, join } from 'node:path';
import type { McpServer } from '../../core/types.js';
import { mkdirp, readFileSafe, writeFileAtomic } from '../../utils/filesystem/fs.js';
import { parseJsoncObject } from '../../utils/text/jsonc-object.js';

export interface McpMergeOptions {
  /** The tool stores neither a description nor which kind of remote transport it is. */
  readonly isLossy?: boolean;
}

function transportKind({ type }: McpServer): string {
  return type === 'sse' || type === 'ws' ? type : 'http';
}

/**
 * Canonical may call the same transport `url` or `http`, so an import never renames
 * it. After a lossy import the description stays, and `sse` while the address does.
 */
function keepCanonicalDetails(
  server: McpServer,
  current: McpServer | undefined,
  isLossy: boolean,
): McpServer {
  if (!current) return server;
  const description = isLossy ? (server.description ?? current.description) : undefined;
  const next = description === undefined ? server : { ...server, description };
  if (!('url' in current) || !('url' in next)) return next;
  const isSameTransport = transportKind(current) === transportKind(next);
  return isSameTransport || (isLossy && current.url === next.url)
    ? { ...next, type: current.type }
    : next;
}

export async function writeMcpWithMerge(
  projectRoot: string,
  canonicalPath: string,
  imported: Record<string, McpServer>,
  { isLossy = false }: McpMergeOptions = {},
): Promise<void> {
  const destPath = join(projectRoot, canonicalPath);
  const existing = parseMcpServers(await readFileSafe(destPath));
  const merged = {
    ...existing,
    ...Object.fromEntries(
      Object.entries(imported).map(([name, server]) => [
        name,
        keepCanonicalDetails(
          server,
          Object.hasOwn(existing, name) ? existing[name] : undefined,
          isLossy,
        ),
      ]),
    ),
  };
  await mkdirp(dirname(destPath));
  await writeFileAtomic(destPath, JSON.stringify({ mcpServers: merged }, null, 2));
}

/** Servers in canonical mcp.json text; `{}` when it is missing or not valid. */
export function parseMcpServers(content: string | null): Record<string, McpServer> {
  const raw = content === null ? undefined : parseJsoncObject(content)?.mcpServers;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, McpServer> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    out[name] = value as McpServer;
  }
  return out;
}
