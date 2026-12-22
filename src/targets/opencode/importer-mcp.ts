/** Import MCP servers from the `mcp` key of OpenCode's config files (V1 and V2 shapes). */

import { AB_MCP } from '../../core/canonical-paths.js';
import type { ImportResult } from '../../core/types.js';
import type { McpServer } from '../../core/mcp-types.js';
import { isRecord } from '../../utils/types/guards.js';
import { writeMcpWithMerge } from '../import/mcp-merge.js';
import { hasV2McpBlock, type ConfigLayer } from './config-format.js';
import { OPENCODE_TARGET } from './constants.js';

function toStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function readServer(entry: Record<string, unknown>): McpServer | null {
  if (entry.enabled === false || entry.disabled === true) return null;
  const desc = typeof entry.description === 'string' ? { description: entry.description } : {};
  if (typeof entry.url === 'string' && entry.url.trim()) {
    return {
      type: 'url',
      url: entry.url,
      headers: toStringRecord(entry.headers),
      env: toStringRecord(entry.environment),
      ...desc,
    };
  }
  if (!Array.isArray(entry.command) || !entry.command.every((part) => typeof part === 'string'))
    return null;
  const [command, ...args] = entry.command as string[];
  if (!command?.trim()) return null;
  return { type: 'stdio', command, args, env: toStringRecord(entry.environment), ...desc };
}

export async function importOpenCodeMcp(
  projectRoot: string,
  layers: readonly ConfigLayer[],
  results: ImportResult[],
): Promise<void> {
  const servers = new Map<string, { path: string; entry: Record<string, unknown> }>();
  // Explicit native V2 server values take precedence over V1 equivalents.
  for (const v2 of [false, true]) {
    for (const { path, settings } of layers) {
      const mcp = settings.mcp;
      if (!isRecord(mcp) || hasV2McpBlock(mcp) !== v2) continue;
      const entries = hasV2McpBlock(mcp) ? mcp.servers : mcp;
      for (const [name, entry] of Object.entries(entries)) {
        if (!isRecord(entry)) continue;
        const lower = servers.get(name)?.entry;
        const effective = { ...lower, ...entry };
        if (
          typeof entry.url === 'string' &&
          lower?.url !== entry.url &&
          !Object.hasOwn(entry, 'headers')
        ) {
          delete effective.headers;
        }
        if (Array.isArray(entry.command) && !Object.hasOwn(entry, 'url')) {
          delete effective.url;
          delete effective.headers;
        }
        if (v2 && Object.hasOwn(entry, 'disabled')) delete effective.enabled;
        servers.set(name, { path, entry: effective });
      }
    }
  }
  const collected = [...servers].flatMap(([name, { path, entry }]) => {
    const server = readServer(entry);
    return server ? [{ name, path, server }] : [];
  });
  if (!collected.length) return;
  await writeMcpWithMerge(
    projectRoot,
    AB_MCP,
    Object.fromEntries(collected.map(({ name, server }) => [name, server])),
    { isLossy: true },
  );
  for (const fromPath of new Set(collected.map(({ path }) => path))) {
    results.push({ feature: 'mcp', fromTool: OPENCODE_TARGET, fromPath, toPath: AB_MCP });
  }
}
