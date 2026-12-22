/**
 * `.mcp.json` is the standard MCP file, shared with any other tool that reads
 * it — claude-code writes the same project path. Both targets must merge it the
 * same way: if their output differed, `resolveOutputCollisions` would hard-fail
 * every run for a user who has both enabled.
 */

import type { GeneratedOutputMerger } from '../catalog/target-descriptor.js';
import {
  CANONICAL_MCP_SERVER_KEYS,
  mcpServersJsonMerger,
} from '../../core/generate/mcp-servers-merge.js';
import { DEEPAGENTS_CLI_MCP_FILE, DEEPAGENTS_CLI_GLOBAL_MCP_FILE } from './constants.js';

export const mergeDeepagentsMcpJson: GeneratedOutputMerger = mcpServersJsonMerger(
  [DEEPAGENTS_CLI_MCP_FILE, DEEPAGENTS_CLI_GLOBAL_MCP_FILE],
  CANONICAL_MCP_SERVER_KEYS,
);
