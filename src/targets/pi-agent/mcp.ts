import type { FeatureGeneratorOutput } from '../catalog/target.interface.js';
import type { LintDiagnostic } from '../../core/types.js';
import type { CanonicalFiles, ImportResult, McpServer } from '../../core/types.js';
import type { GeneratedOutputMerger, TargetLayoutScope } from '../catalog/target-descriptor.js';
import { join } from 'node:path';
import { AB_MCP } from '../../core/canonical-paths.js';
import { isRecord } from '../../utils/types/guards.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { claimEntries, mergeOwnedEntries } from '../../core/generate/keyed-entry-ownership.js';
import { writeMcpWithMerge } from '../import/mcp-merge.js';
import { toStringArray, toStringRecord } from '../import/shared-import-helpers.js';
import { createWarning } from '../../core/lint/shared/helpers.js';
import { PI_AGENT_MCP_FILE, PI_AGENT_GLOBAL_MCP_FILE, PI_AGENT_TARGET } from './constants.js';

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function decode(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** Pi infers stdio or Streamable HTTP from command/url. It cannot run legacy SSE. */
export function generateMcp(canonical: CanonicalFiles): FeatureGeneratorOutput[] {
  const servers = Object.entries(canonical.mcp?.mcpServers ?? {}).flatMap(([name, server]) => {
    if ('url' in server && server.type === 'sse') return [];
    const description = server.description ? { description: server.description } : {};
    const native =
      'url' in server
        ? { url: server.url, headers: server.headers, ...description }
        : { command: server.command, args: server.args, env: server.env, ...description };
    return [[name, native] as const];
  });
  return servers.length
    ? [
        {
          path: PI_AGENT_MCP_FILE,
          content: JSON.stringify({ mcpServers: Object.fromEntries(servers) }, null, 2),
        },
      ]
    : [];
}

export function lintMcp(canonical: CanonicalFiles): LintDiagnostic[] {
  return Object.entries(canonical.mcp?.mcpServers ?? {}).flatMap(([name, server]) => {
    if (!('url' in server)) return [];
    const limitation =
      server.type === 'sse'
        ? 'Pi does not support legacy SSE. This server is not projected.'
        : Object.keys(server.env).length
          ? 'Pi HTTP servers do not accept env. Bind variables in headers or use native OAuth.'
          : null;
    return limitation ? [createWarning(AB_MCP, PI_AGENT_TARGET, `${name}: ${limitation}`)] : [];
  });
}

/** Keeps the user's extra keys, but never carries OAuth or headers to a changed endpoint. */
function mergePiServer(before: unknown, after: unknown): Record<string, unknown> {
  const current = record(before);
  const server = record(after);
  const sameEndpoint =
    typeof server.url === 'string'
      ? current.url === server.url
      : current.command === server.command &&
        JSON.stringify(toStringArray(current.args)) === JSON.stringify(server.args);
  if (sameEndpoint) return { ...current, ...server };
  return typeof current.enabled === 'boolean' ? { enabled: current.enabled, ...server } : server;
}

export const mergePiMcp: GeneratedOutputMerger = (existing, pending, incoming, path, ledger) => {
  if (path !== PI_AGENT_MCP_FILE && path !== PI_AGENT_GLOBAL_MCP_FILE) return null;
  const servers = decode(incoming)?.mcpServers;
  const raw = pending?.content ?? existing;
  if (!isRecord(servers)) return raw ?? incoming;
  const base = raw?.trim() ? decode(raw) : {};
  claimEntries(ledger, 'mcpServers', servers, base === null ? 'left-alone' : 'merged');
  if (!raw?.trim()) return incoming;
  if (base === null) return raw;
  const merged = mergeOwnedEntries(
    record(base.mcpServers),
    servers,
    ledger?.previous('mcpServers'),
    mergePiServer,
  );
  return JSON.stringify({ ...base, mcpServers: merged }, null, 2);
};

export async function importPiMcp(
  root: string,
  scope: TargetLayoutScope,
  results: ImportResult[],
): Promise<void> {
  const fromPath = join(root, scope === 'global' ? PI_AGENT_GLOBAL_MCP_FILE : PI_AGENT_MCP_FILE);
  const raw = await readFileSafe(fromPath);
  const imported: Array<[string, McpServer]> = [];
  for (const [name, value] of Object.entries(record(raw ? decode(raw)?.mcpServers : null))) {
    const server = record(value);
    if (server.enabled === false || server.type === 'sse') continue;
    const description =
      typeof server.description === 'string' ? { description: server.description } : {};
    if (typeof server.url === 'string' && server.url.trim()) {
      imported.push([
        name,
        {
          type: 'http',
          url: server.url,
          headers: toStringRecord(server.headers),
          env: {},
          ...description,
        },
      ]);
    } else if (typeof server.command === 'string' && server.command.trim()) {
      imported.push([
        name,
        {
          type: 'stdio',
          command: server.command,
          args: toStringArray(server.args),
          env: toStringRecord(server.env),
          ...description,
        },
      ]);
    }
  }
  if (!imported.length) return;
  await writeMcpWithMerge(root, AB_MCP, Object.fromEntries(imported));
  results.push({ feature: 'mcp', fromTool: PI_AGENT_TARGET, fromPath, toPath: AB_MCP });
}
