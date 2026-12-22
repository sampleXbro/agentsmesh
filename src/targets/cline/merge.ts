/**
 * Cline files agentsmesh writes into, or wrote into before, that it does not own outright.
 *
 *   - `~/.cline/data/settings/cline_mcp_settings.json` — Cline's MCP settings file. Cline
 *     itself keeps `disabled`, `autoApprove` and `timeout` per server in it, so servers
 *     merge one by one and keys canonical cannot express stay.
 *   - `.cline/mcp.json` — written in project scope by earlier versions, but Cline never
 *     reads it. It is not generated any more; the merger only takes back the servers that
 *     the lock recorded.
 *   - `.cline/agents.yaml` — the combined manifest of earlier versions. agentsmesh owns
 *     only its `agents` key, every other top-level key stays, and the file is never deleted.
 */

import { firstMerger, type GeneratedOutputMerger } from '../catalog/target-descriptor.js';
import { ownedYamlKeysMerger } from '../../core/generate/yaml-owned-keys.js';
import {
  CANONICAL_MCP_SERVER_KEYS,
  mcpServersJsonMerger,
} from '../../core/generate/mcp-servers-merge.js';
import { CLINE_AGENTS_FILE, CLINE_GLOBAL_MCP_SETTINGS, CLINE_MCP_SETTINGS } from './constants.js';

const mergeMcp = mcpServersJsonMerger(
  [CLINE_MCP_SETTINGS, CLINE_GLOBAL_MCP_SETTINGS],
  CANONICAL_MCP_SERVER_KEYS,
);
const mergeAgents = ownedYamlKeysMerger([CLINE_AGENTS_FILE], ['agents']);

export const mergeClineOutput: GeneratedOutputMerger = firstMerger([mergeMcp, mergeAgents]);
