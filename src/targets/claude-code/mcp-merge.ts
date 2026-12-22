/**
 * `.mcp.json` (project) and `.claude.json` (global) are shared user files:
 * `~/.claude.json` holds the whole Claude Code account and project state
 * (oauthAccount, projects, history), and `claude mcp add` writes servers into
 * both. agentsmesh owns only the servers it wrote.
 */

import type { GeneratedOutputMerger } from '../catalog/target-descriptor.js';
import {
  CANONICAL_MCP_SERVER_KEYS,
  mcpServersJsonMerger,
} from '../../core/generate/mcp-servers-merge.js';
import { CLAUDE_MCP_JSON, CLAUDE_GLOBAL_MCP_JSON } from './constants.js';

// Must merge exactly like deepagents-cli, which writes the same `.mcp.json`.
export const mergeClaudeMcpJson: GeneratedOutputMerger = mcpServersJsonMerger(
  [CLAUDE_MCP_JSON, CLAUDE_GLOBAL_MCP_JSON],
  CANONICAL_MCP_SERVER_KEYS,
);
