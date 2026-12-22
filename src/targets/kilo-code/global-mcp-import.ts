/** Read current Kilo MCP config in both scopes and older project MCP files. */
import { AB_MCP } from '../../core/canonical-paths.js';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { ImportResult } from '../../core/types.js';
import type { McpServer } from '../../core/mcp-types.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { parseJsoncObject } from '../../utils/text/jsonc-object.js';
import { isRecord } from '../../utils/types/guards.js';
import { writeMcpWithMerge } from '../import/mcp-merge.js';
import { importClaudeMcpEntries } from '../claude-code/mcp-format.js';
import { logger } from '../../utils/output/logger.js';
import { hasV2McpBlock } from '../opencode/config-format.js';
import { kiloConfigLayers, kiloConfigPaths } from './config-paths.js';
import { fromKiloMcpServer } from './mcp-format.js';
import { KILO_CODE_LEGACY_MCP_FILE, KILO_CODE_MCP_FILE, KILO_CODE_TARGET } from './constants.js';

type ServerConfig = Record<string, unknown>;

interface ImportedServer {
  server: McpServer;
  path: string;
}

function mergeNativeServer(lower: ServerConfig, upper: ServerConfig): ServerConfig {
  const merged = { ...lower, ...upper };
  const remote = merged.type === 'remote';
  const identity = remote ? 'url' : 'command';
  if (lower.type !== merged.type || !isDeepStrictEqual(lower[identity], merged[identity])) {
    // A new URL or command (including its arguments) is a new recipient.
    // Inherit only the transport discriminator and explicit enable/disable state.
    return { type: merged.type, enabled: lower.enabled, disabled: lower.disabled, ...upper };
  }

  const field = remote ? 'headers' : 'environment';
  if (isRecord(lower[field]) && isRecord(upper[field])) {
    merged[field] = { ...lower[field], ...upper[field] };
  }
  return merged;
}

interface Block {
  path: string;
  servers: Record<string, unknown>;
}

/** The `key` map of `file`, or null when the file or the key is missing. */
async function readBlock(root: string, file: string, key: string): Promise<Block | null> {
  const path = join(root, file);
  const text = await readFileSafe(path);
  const block = text === null ? null : parseJsoncObject(text)?.[key];
  const servers = hasV2McpBlock(block) ? block.servers : block;
  return isRecord(servers) ? { path, servers } : null;
}

/** Say what happened to the retired store: it was imported, or it still starts servers. */
function warnAboutRetiredStore(imported: boolean, leftBehind: readonly string[]): void {
  if (imported) {
    logger.warn(
      `Kilo Code: MCP servers were imported from ${KILO_CODE_MCP_FILE}, which is a retired file. They now go to the Kilo config file. Delete ${KILO_CODE_MCP_FILE} after the next generate.`,
    );
  } else if (leftBehind.length > 0) {
    logger.warn(
      `Kilo Code: ${KILO_CODE_MCP_FILE} is a retired file and was not imported, because the Kilo config file defines MCP servers. Kilo still starts these servers from it: ${leftBehind.join(', ')}. Delete ${KILO_CODE_MCP_FILE}, or move them to ${AB_MCP}.`,
    );
  }
}

/** Layer native settings over old MCP stores; never re-enable a disabled server. */
export async function importKiloMcp(
  projectRoot: string,
  results: ImportResult[],
  scope: TargetLayoutScope,
): Promise<void> {
  const layers: Block[] = [];
  const kiloFiles = kiloConfigPaths(scope);
  let isRetiredStale = false;
  for (const file of kiloConfigLayers(scope)) {
    const layer = await readBlock(projectRoot, file, 'mcp');
    if (!layer) continue;
    layers.push(layer);
    // Generation writes these and not the retired store, which may hold removed servers.
    if (kiloFiles.includes(file)) isRetiredStale = true;
  }

  const collected = new Map<string, ImportedServer>();
  const leftBehind = new Set<string>();
  const oldStores = scope === 'project' ? [KILO_CODE_LEGACY_MCP_FILE, KILO_CODE_MCP_FILE] : [];
  for (const file of oldStores) {
    const store = await readBlock(projectRoot, file, 'mcpServers');
    if (!store) continue;
    const isStale = file === KILO_CODE_MCP_FILE && isRetiredStale;
    for (const [name, value] of Object.entries(store.servers)) {
      const isOff = isRecord(value) && (value.disabled === true || value.enabled === false);
      const server = isOff ? undefined : importClaudeMcpEntries({ [name]: value })[name];
      if (isOff || (isStale && server)) collected.delete(name);
      if (!server) continue;
      if (isStale) leftBehind.add(name);
      else collected.set(name, { server, path: store.path });
    }
  }

  // Native files deep-merge. Keep fields emitted by a lower layer until a
  // higher layer overrides them; disabled-only overlays are common.
  const native = new Map<string, { value: ServerConfig; path: string }>();
  for (const { path, servers } of layers) {
    for (const [name, value] of Object.entries(servers)) {
      if (value === null) {
        native.delete(name);
        collected.delete(name);
        leftBehind.delete(name);
        continue;
      }
      if (!isRecord(value)) continue;
      const lower = native.get(name);
      native.set(name, { path, value: lower ? mergeNativeServer(lower.value, value) : value });
    }
  }
  for (const [name, { value, path }] of native) {
    collected.delete(name);
    leftBehind.delete(name);
    const server = fromKiloMcpServer(value);
    if (server) collected.set(name, { server, path });
  }
  const retiredPath = join(projectRoot, KILO_CODE_MCP_FILE);
  const usedRetired = [...collected.values()].some(({ path }) => path === retiredPath);
  warnAboutRetiredStore(usedRetired, [...leftBehind]);
  if (collected.size === 0) return;
  await writeMcpWithMerge(
    projectRoot,
    AB_MCP,
    Object.fromEntries([...collected].map(([name, entry]) => [name, entry.server])),
    { isLossy: true },
  );
  for (const fromPath of new Set([...collected.values()].map(({ path }) => path))) {
    results.push({ feature: 'mcp', fromTool: KILO_CODE_TARGET, fromPath, toPath: AB_MCP });
  }
}

export function importGlobalKiloMcp(projectRoot: string, results: ImportResult[]): Promise<void> {
  return importKiloMcp(projectRoot, results, 'global');
}
