/**
 * Copilot writes MCP servers at two paths, with two schemas and two owners.
 *
 * `.vscode/mcp.json` is a shared VS Code file: its `inputs` array holds the
 * user's secret-prompt definitions and other extensions read the same file.
 *
 * `~/.copilot/mcp-config.json` is the file `copilot mcp add` writes, keyed by
 * `mcpServers`; `.github/mcp.json` is its project twin.
 *
 * In all three agentsmesh owns only the servers it wrote, and of those only the
 * fields canonical can express: the `tools` allow-list, the enabled state and
 * every other top-level key stay the user's.
 */

import type { GeneratedOutputMerger } from '../catalog/target-descriptor.js';
import {
  CANONICAL_MCP_SERVER_KEYS,
  mcpServersJsonMerger,
} from '../../core/generate/mcp-servers-merge.js';
import { COPILOT_MCP_JSON, COPILOT_GLOBAL_MCP, COPILOT_PROJECT_CLI_MCP } from './constants.js';

const mergeProjectMcpJson = mcpServersJsonMerger([COPILOT_MCP_JSON], CANONICAL_MCP_SERVER_KEYS, {
  container: 'servers',
});
const mergeGlobalMcpConfig = mcpServersJsonMerger(
  [COPILOT_GLOBAL_MCP, COPILOT_PROJECT_CLI_MCP],
  CANONICAL_MCP_SERVER_KEYS,
);

export const mergeCopilotMcpJson: GeneratedOutputMerger = (
  existing,
  pending,
  newContent,
  resolvedPath,
  ledger,
) =>
  mergeProjectMcpJson(existing, pending, newContent, resolvedPath, ledger) ??
  mergeGlobalMcpConfig(existing, pending, newContent, resolvedPath, ledger);
