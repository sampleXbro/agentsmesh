/** Read current Kilo MCP config in both scopes and older project MCP files. */
import { AB_MCP } from '../../core/canonical-paths.js';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { ImportResult } from '../../core/types.js';
import type { McpServer } from '../../core/mcp-types.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { isRecord } from '../../utils/types/guards.js';
import { writeMcpWithMerge } from '../import/mcp-merge.js';
import { importClaudeMcpEntries } from '../claude-code/mcp-format.js';
import { fromKiloMcpServer, parseKiloConfig } from './mcp-format.js';
import {
  KILO_CODE_LEGACY_MCP_FILE,
  KILO_CODE_MCP_FILE,
  KILO_CODE_TARGET,
  KILO_GLOBAL_CONFIG_FILE,
} from './constants.js';

const PROJECT_FILES = [
  'opencode.jsonc',
  'opencode.json',
  'kilo.jsonc',
  'kilo.json',
  '.kilocode/opencode.jsonc',
  '.kilocode/opencode.json',
  '.kilocode/kilo.jsonc',
  '.kilocode/kilo.json',
  '.kilo/opencode.jsonc',
  '.kilo/opencode.json',
  '.kilo/kilo.jsonc',
  '.kilo/kilo.json',
];

const GLOBAL_FILES = [
  '.config/kilo/config.json',
  '.config/kilo/opencode.jsonc',
  '.config/kilo/opencode.json',
  KILO_GLOBAL_CONFIG_FILE,
  '.config/kilo/kilo.json',
];

type ServerConfig = Record<string, unknown>;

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

/** Layer native settings over old MCP stores; never re-enable a disabled server. */
export async function importKiloMcp(
  projectRoot: string,
  results: ImportResult[],
  scope: TargetLayoutScope,
): Promise<void> {
  const legacy = scope === 'project' ? [KILO_CODE_LEGACY_MCP_FILE, KILO_CODE_MCP_FILE] : [];
  const files = scope === 'project' ? PROJECT_FILES : GLOBAL_FILES;
  const collected = new Map<string, { server: McpServer; path: string }>();
  for (const relative of legacy) {
    const path = join(projectRoot, relative);
    const text = await readFileSafe(path);
    const raw = text === null ? null : parseKiloConfig(text)?.mcpServers;
    if (!isRecord(raw)) continue;
    for (const [name, value] of Object.entries(raw)) {
      if (isRecord(value) && (value.disabled === true || value.enabled === false)) {
        collected.delete(name);
        continue;
      }
      const server = importClaudeMcpEntries({ [name]: value })[name];
      if (server) collected.set(name, { server, path });
    }
  }

  // Native files deep-merge. Keep fields emitted by a lower layer until a
  // higher layer overrides them; disabled-only overlays are common.
  const native = new Map<string, { value: Record<string, unknown>; path: string }>();
  for (const relative of files) {
    const path = join(projectRoot, relative);
    const text = await readFileSafe(path);
    const raw = text === null ? null : parseKiloConfig(text)?.mcp;
    if (!isRecord(raw)) continue;
    for (const [name, value] of Object.entries(raw)) {
      if (value === null) {
        native.delete(name);
        collected.delete(name);
        continue;
      }
      if (!isRecord(value)) continue;
      const lower = native.get(name);
      native.set(name, { path, value: lower ? mergeNativeServer(lower.value, value) : value });
    }
  }
  for (const [name, { value, path }] of native) {
    collected.delete(name);
    const server = fromKiloMcpServer(value);
    if (server) collected.set(name, { server, path });
  }
  if (collected.size === 0) return;
  await writeMcpWithMerge(
    projectRoot,
    AB_MCP,
    Object.fromEntries([...collected].map(([name, entry]) => [name, entry.server])),
  );
  for (const fromPath of new Set([...collected.values()].map(({ path }) => path))) {
    results.push({ feature: 'mcp', fromTool: KILO_CODE_TARGET, fromPath, toPath: AB_MCP });
  }
}

export function importGlobalKiloMcp(projectRoot: string, results: ImportResult[]): Promise<void> {
  return importKiloMcp(projectRoot, results, 'global');
}
