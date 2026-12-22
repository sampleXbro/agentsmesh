/** Maps MCP servers between Cline's settings files and the canonical format. */

import { AB_MCP } from '../../core/canonical-paths.js';
import { join } from 'node:path';
import type { ImportResult } from '../../core/types.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import type { McpServer } from '../../core/types.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { writeMcpWithMerge } from '../import/mcp-merge.js';
import {
  CLINE_TARGET,
  CLINE_MCP_SETTINGS,
  CLINE_GLOBAL_MCP_SETTINGS,
  CLINE_MCP_SETTINGS_LEGACY,
  CLINE_MCP_SETTINGS_LEGACY_AGENTSMESH,
} from './constants.js';

/** Filter an unknown record down to its string-valued string-keyed entries. */
function toStringRecord(raw: unknown): Record<string, string> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

/** Cline requires the exact camel-case name for Streamable HTTP. */
function clineTransport(canonicalType: string): string {
  return canonicalType === 'sse' ? 'sse' : 'streamableHttp';
}

export function mapCanonicalServerToCline(server: McpServer): Record<string, unknown> {
  const description = server.description === undefined ? {} : { description: server.description };
  if ('url' in server) {
    const { url, headers } = server;
    return { ...description, type: clineTransport(server.type), url, headers };
  }
  const { command, args, env } = server;
  return { ...description, type: 'stdio', command, args, env };
}

export function mapClineServerToCanonical(raw: unknown): McpServer | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.disabled === true) return null;
  const transport = typeof obj.type === 'string' ? obj.type : undefined;
  const transportType = typeof obj.transportType === 'string' ? obj.transportType : undefined;
  const env = toStringRecord(obj.env);
  const description = typeof obj.description === 'string' ? obj.description : undefined;

  const command = typeof obj.command === 'string' ? obj.command : '';
  if (command) {
    const args = Array.isArray(obj.args)
      ? obj.args.filter((x): x is string => typeof x === 'string')
      : [];
    return {
      ...(description !== undefined && { description }),
      type: 'stdio',
      command,
      args,
      env,
    };
  }

  // Cline reads a url server without a type as SSE.
  if (typeof obj.url === 'string') {
    return {
      ...(description !== undefined && { description }),
      type: (transport ?? transportType ?? 'sse') === 'sse' ? 'sse' : 'http',
      url: obj.url,
      headers: toStringRecord(obj.headers),
      env,
    };
  }

  return null;
}

export async function importClineMcp(
  projectRoot: string,
  results: ImportResult[],
  scope: TargetLayoutScope = 'project',
): Promise<void> {
  // Cline reads no project file; these are the names earlier agentsmesh versions wrote.
  const candidates =
    scope === 'global'
      ? [CLINE_GLOBAL_MCP_SETTINGS]
      : [CLINE_MCP_SETTINGS, CLINE_MCP_SETTINGS_LEGACY, CLINE_MCP_SETTINGS_LEGACY_AGENTSMESH];
  const candidatePaths = candidates.map((path) => join(projectRoot, path));
  let mcpPath: string | null = null;
  let mcpContent: string | null = null;

  for (const candidatePath of candidatePaths) {
    const candidateContent = await readFileSafe(candidatePath);
    if (candidateContent !== null) {
      mcpPath = candidatePath;
      mcpContent = candidateContent;
      break;
    }
  }

  if (mcpContent === null) return;
  const sourcePath = mcpPath ?? candidatePaths[0]!;

  let parsed: Record<string, unknown> | undefined;
  try {
    parsed = JSON.parse(mcpContent) as Record<string, unknown>;
  } catch {
    // skip malformed
  }
  const mcpServersRaw = parsed?.mcpServers;
  if (
    mcpServersRaw !== undefined &&
    typeof mcpServersRaw === 'object' &&
    mcpServersRaw !== null &&
    Object.keys(mcpServersRaw).length > 0
  ) {
    const mcpServers: Record<string, McpServer> = {};
    for (const [n, val] of Object.entries(mcpServersRaw)) {
      const server = mapClineServerToCanonical(val);
      if (server) mcpServers[n] = server;
    }
    if (Object.keys(mcpServers).length > 0) {
      await writeMcpWithMerge(projectRoot, AB_MCP, mcpServers);
      results.push({
        fromTool: CLINE_TARGET,
        fromPath: sourcePath,
        toPath: AB_MCP,
        feature: 'mcp',
      });
    }
  }
}
