/** Co-owned TRAE MCP settings; native hook groups are merged in hooks.ts. */
import { firstMerger, type GeneratedOutputMerger } from '../catalog/target-descriptor.js';
import { ownedJsonKeysMerger } from '../../core/generate/json-owned-keys.js';
import {
  CANONICAL_MCP_SERVER_KEYS,
  mcpServersJsonMerger,
} from '../../core/generate/mcp-servers-merge.js';
import { TRAE_GLOBAL_MCP_FILE, TRAE_LEGACY_GLOBAL_HOOKS_FILE, TRAE_MCP_FILE } from './constants.js';

const mergeMcp = mcpServersJsonMerger(
  [TRAE_MCP_FILE, TRAE_GLOBAL_MCP_FILE],
  CANONICAL_MCP_SERVER_KEYS,
);
// Only old-hooks.ts writes this file, to take back what older versions put there.
const mergeOldGlobalHooks = ownedJsonKeysMerger([TRAE_LEGACY_GLOBAL_HOOKS_FILE], ['hooks']);

export const mergeTraeOutput: GeneratedOutputMerger = firstMerger([mergeMcp, mergeOldGlobalHooks]);
