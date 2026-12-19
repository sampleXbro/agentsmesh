/** Co-owned TRAE MCP settings; native hook groups are merged in hooks.ts. */
import type { GeneratedOutputMerger } from '../catalog/target-descriptor.js';
import {
  CANONICAL_MCP_SERVER_KEYS,
  mcpServersJsonMerger,
} from '../../core/generate/mcp-servers-merge.js';
import { TRAE_GLOBAL_MCP_FILE, TRAE_LEGACY_GLOBAL_HOOKS_FILE, TRAE_MCP_FILE } from './constants.js';

const mergeMcp = mcpServersJsonMerger(
  [TRAE_MCP_FILE, TRAE_GLOBAL_MCP_FILE],
  CANONICAL_MCP_SERVER_KEYS,
);
export const mergeTraeOutput: GeneratedOutputMerger = (existing, pending, content, path) => {
  // Protect existing CN-edition files from stale cleanup; never generate there.
  if (path === TRAE_LEGACY_GLOBAL_HOOKS_FILE) return existing;
  return mergeMcp(existing, pending, content, path);
};
