/** Native global and layered project MCP files for Copilot CLI and VS Code. */

import { AB_MCP } from '../../core/canonical-paths.js';
import { join } from 'node:path';
import type { CanonicalFiles, GenerateResult, ImportResult, McpServer } from '../../core/types.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { writeMcpWithMerge } from '../import/mcp-merge.js';
import {
  COPILOT_TARGET,
  COPILOT_GLOBAL_MCP,
  COPILOT_PROJECT_CLI_MCP,
  COPILOT_MCP_JSON,
} from './constants.js';
import { serializeCopilotMcp } from './mcp-generator.js';
import { importClaudeMcpEntries } from '../claude-code/mcp-format.js';
import { isRecord } from '../../utils/types/guards.js';
import { parse as parseJsonc, type ParseError } from 'jsonc-parser';

function computeStatus(existing: string | null, content: string): GenerateResult['status'] {
  if (existing === null) return 'created';
  if (existing !== content) return 'updated';
  return 'unchanged';
}

/** Emits ~/.copilot/mcp-config.json from canonical MCP servers in global scope. */
export async function generateCopilotGlobalMcp(
  canonical: CanonicalFiles,
  projectRoot: string,
): Promise<GenerateResult[]> {
  if (!canonical.mcp || Object.keys(canonical.mcp.mcpServers).length === 0) return [];
  const content = serializeCopilotMcp(canonical.mcp, 'cli');
  const existing = await readFileSafe(join(projectRoot, COPILOT_GLOBAL_MCP));
  return [
    {
      target: COPILOT_TARGET,
      path: COPILOT_GLOBAL_MCP,
      content,
      currentContent: existing ?? undefined,
      status: computeStatus(existing, content),
    },
  ];
}

function parseDocument(raw: string): Record<string, unknown> | null {
  const errors: ParseError[] = [];
  const parsed: unknown = parseJsonc(raw, errors, { allowTrailingComma: true });
  return errors.length === 0 && isRecord(parsed) ? parsed : null;
}

export function importCopilotMcpEntries(input: unknown): Record<string, McpServer> {
  if (!isRecord(input)) return {};
  const normalized = Object.fromEntries(
    Object.entries(input).map(([name, server]) => [
      name,
      isRecord(server) && server.type === 'local' ? { ...server, type: 'stdio' } : server,
    ]),
  );
  return importClaudeMcpEntries(normalized);
}

type McpDocument = { relativePath: string; key: 'servers' | 'mcpServers' };

async function importCopilotMcpLayers(
  root: string,
  layers: McpDocument[],
  results: ImportResult[],
): Promise<void> {
  const effective = new Map<string, { server: McpServer; path: string }>();
  for (const { relativePath, key } of layers) {
    const path = join(root, relativePath);
    const content = await readFileSafe(path);
    if (!content) continue;
    const entries = parseDocument(content)?.[key];
    if (!isRecord(entries)) continue;
    const normalized = importCopilotMcpEntries(entries);
    for (const [name, raw] of Object.entries(entries)) {
      if (isRecord(raw) && (raw.enabled === false || raw.disabled === true)) {
        // A disabled higher-precedence definition shadows the lower one.
        effective.delete(name);
      } else if (Object.hasOwn(normalized, name)) {
        effective.set(name, { server: normalized[name]!, path });
      }
    }
  }
  if (!effective.size) return;
  await writeMcpWithMerge(
    root,
    AB_MCP,
    Object.fromEntries([...effective].map(([name, { server }]) => [name, server])),
  );
  for (const fromPath of new Set([...effective.values()].map(({ path }) => path))) {
    results.push({ fromTool: COPILOT_TARGET, fromPath, toPath: AB_MCP, feature: 'mcp' });
  }
}

export function importCopilotGlobalMcp(root: string, results: ImportResult[]): Promise<void> {
  return importCopilotMcpLayers(
    root,
    [{ relativePath: COPILOT_GLOBAL_MCP, key: 'mcpServers' }],
    results,
  );
}

export function importCopilotProjectCliMcp(root: string, results: ImportResult[]): Promise<void> {
  return importCopilotMcpLayers(
    root,
    [
      { relativePath: COPILOT_MCP_JSON, key: 'servers' },
      { relativePath: COPILOT_PROJECT_CLI_MCP, key: 'mcpServers' },
      { relativePath: '.mcp.json', key: 'mcpServers' },
    ],
    results,
  );
}
