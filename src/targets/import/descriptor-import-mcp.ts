/** The `mcpJson` import mode: read a tool's MCP server map into canonical `mcp.json`. */

import { join } from 'node:path';
import type { ImportResult, McpServer } from '../../core/types.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { parseJsoncObject } from '../../utils/text/jsonc-object.js';
import { isRecord } from '../../utils/types/guards.js';
import type { ImportFeatureSpec } from '../catalog/import-descriptor.js';
import { resolveCanonicalFilePath } from './descriptor-import-files.js';
import { writeMcpWithMerge } from './mcp-merge.js';
import { toStringArray, toStringRecord } from './shared-import-helpers.js';

/** Canonical form of one entry, or null when it has neither a command nor a URL. */
function toMcpServer(value: unknown): McpServer | null {
  if (!isRecord(value)) return null;
  const description =
    typeof value.description === 'string' ? { description: value.description } : {};
  const env = toStringRecord(value.env);
  if (typeof value.command === 'string') {
    return {
      type: typeof value.type === 'string' ? value.type : 'stdio',
      command: value.command,
      args: toStringArray(value.args),
      env,
      ...description,
    };
  }
  if (typeof value.url === 'string') {
    return {
      type: typeof value.type === 'string' ? value.type : 'http',
      url: value.url,
      headers: toStringRecord(value.headers),
      env,
      ...description,
    };
  }
  return null;
}

function warnSkipped(srcPath: string, reason: string): void {
  process.stderr.write(`⚠ skipping MCP servers in ${srcPath.replaceAll('\\', '/')}: ${reason}\n`);
}

/** Names the decoder left out, unless it names its servers in a new way. */
function leftOutNames(raw: unknown, decoded: unknown): string[] {
  if (!isRecord(raw) || !isRecord(decoded)) return [];
  const isRenamed = Object.keys(decoded).some((name) => !Object.hasOwn(raw, name));
  return isRenamed ? [] : Object.keys(raw).filter((name) => !Object.hasOwn(decoded, name));
}

function importServers(
  spec: ImportFeatureSpec,
  content: string,
  srcPath: string,
): Record<string, McpServer> {
  const settings = parseJsoncObject(content);
  if (settings === null) warnSkipped(srcPath, 'the file is not valid JSON');
  const native = settings?.[spec.mcpServersKey ?? 'mcpServers'];
  let raw = native;
  if (spec.decodeMcpServers) {
    // Plugin code: whatever it throws or returns must not stop the other imports.
    try {
      raw = spec.decodeMcpServers(native);
    } catch (err) {
      warnSkipped(srcPath, err instanceof Error ? err.message : String(err));
      return {};
    }
  }
  if (!isRecord(raw)) return {};
  const leftOut = leftOutNames(native, raw);
  if (leftOut.length > 0) {
    warnSkipped(srcPath, `switched off, or of a kind canonical cannot hold: ${leftOut.join(', ')}`);
  }
  const servers: Array<[string, McpServer]> = [];
  const invalid: string[] = [];
  for (const [name, value] of Object.entries(raw)) {
    const server = toMcpServer(value);
    if (server) servers.push([name, server]);
    else invalid.push(name);
  }
  if (spec.decodeMcpServers && invalid.length > 0) {
    warnSkipped(srcPath, `not a command or url server: ${invalid.join(', ')}`);
  }
  return Object.fromEntries(servers);
}

export async function runMcpJson(
  spec: ImportFeatureSpec,
  sources: readonly string[],
  projectRoot: string,
  fromTool: string,
): Promise<ImportResult[]> {
  if (!spec.canonicalFilename) {
    throw new Error(`mcpJson spec for ${spec.feature} must set canonicalFilename`);
  }
  const canonicalPath = resolveCanonicalFilePath(spec);
  for (const rel of sources) {
    const srcPath = join(projectRoot, rel);
    const content = await readFileSafe(srcPath);
    if (content === null) continue;
    const imported = importServers(spec, content, srcPath);
    if (Object.keys(imported).length === 0) return [];
    await writeMcpWithMerge(projectRoot, canonicalPath, imported);
    return [{ fromTool, fromPath: srcPath, toPath: canonicalPath, feature: spec.feature }];
  }
  return [];
}
