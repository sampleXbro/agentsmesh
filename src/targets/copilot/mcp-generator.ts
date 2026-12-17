import type { CanonicalFiles, McpConfig } from '../../core/types.js';
import type { GenerateFeatureContext } from '../catalog/target.interface.js';
import { COPILOT_MCP_JSON, COPILOT_PROJECT_CLI_MCP } from './constants.js';
import type { RulesOutput } from './generator.js';

export function serializeCopilotMcp(config: McpConfig, surface: 'cli' | 'vscode'): string {
  const entries = Object.entries(config.mcpServers).map(([name, server]) => {
    const description = server.description ? { description: server.description } : {};
    return [
      name,
      'url' in server
        ? {
            type: server.type === 'sse' ? 'sse' : 'http',
            url: server.url,
            headers: server.headers,
            ...description,
          }
        : {
            type: surface === 'cli' ? 'local' : 'stdio',
            command: server.command,
            args: server.args,
            env: server.env,
            ...description,
          },
    ];
  });
  const key = surface === 'cli' ? 'mcpServers' : 'servers';
  return JSON.stringify({ [key]: Object.fromEntries(entries) }, null, 2);
}

/** VS Code and Copilot CLI read different project paths and transport names. */
export function generateMcp(
  canonical: CanonicalFiles,
  ctx?: GenerateFeatureContext,
): RulesOutput[] {
  if (ctx?.scope === 'global') return [];
  if (!canonical.mcp || Object.keys(canonical.mcp.mcpServers).length === 0) return [];
  return [
    { path: COPILOT_MCP_JSON, content: serializeCopilotMcp(canonical.mcp, 'vscode') },
    { path: COPILOT_PROJECT_CLI_MCP, content: serializeCopilotMcp(canonical.mcp, 'cli') },
  ];
}
