/** JSONC-compatible config readers for OpenCode V1 and V2. */
import { join } from 'node:path';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { parseJsoncObject } from '../../utils/text/jsonc-object.js';
import { isRecord } from '../../utils/types/guards.js';
import type { TargetLayoutScope } from '../catalog/target-descriptor.js';

/** A V1 server can be named "servers"; distinguish its type from a V2 map. */
export function hasV2McpBlock(mcp: unknown): mcp is Record<string, unknown> & {
  servers: Record<string, unknown>;
} {
  return (
    isRecord(mcp) &&
    isRecord(mcp.servers) &&
    mcp.servers.type !== 'local' &&
    mcp.servers.type !== 'remote' &&
    typeof mcp.servers.url !== 'string' &&
    !Array.isArray(mcp.servers.command)
  );
}

export function codeConfigPaths(scope: TargetLayoutScope): string[] {
  return scope === 'global'
    ? ['.config/opencode/opencode.json', '.config/opencode/opencode.jsonc']
    : ['opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.opencode/opencode.jsonc'];
}

export interface ConfigLayer {
  /** Relative to the root, for messages. */
  file: string;
  path: string;
  settings: Record<string, unknown>;
}

export async function readConfigLayers(
  root: string,
  scope: TargetLayoutScope,
): Promise<ConfigLayer[]> {
  const layers: ConfigLayer[] = [];
  for (const file of codeConfigPaths(scope)) {
    const path = join(root, file);
    const content = await readFileSafe(path);
    if (content === null) continue;
    const settings = parseJsoncObject(content);
    if (settings) layers.push({ file, path, settings });
  }
  return layers;
}
