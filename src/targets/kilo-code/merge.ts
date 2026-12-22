/** Update only the Kilo-owned settings paths, without erasing JSONC comments. */
import type { GeneratedOutputMerger } from '../catalog/target-descriptor.js';
import { draftJsonc } from '../../utils/text/jsonc-draft.js';
import { parseJsoncObject } from '../../utils/text/jsonc-object.js';
import { isRecord } from '../../utils/types/guards.js';
import {
  CANONICAL_MCP_SERVER_KEYS,
  mcpServersJsonMerger,
} from '../../core/generate/mcp-servers-merge.js';
import { claimEntries } from '../../core/generate/keyed-entry-ownership.js';
import {
  assertMcpMap,
  overlayInstructions,
  overlayMcp,
  overlayPermission,
} from '../opencode/config-overlay.js';
import { kiloConfigPaths } from './config-paths.js';
import { KILO_CODE_MCP_FILE } from './constants.js';

const SERVER_FIELDS = ['type', 'command', 'environment', 'url', 'headers'];

export const mergeKiloConfig: GeneratedOutputMerger = (
  existing,
  pending,
  newContent,
  resolvedPath,
  ledger,
) => {
  if (![...kiloConfigPaths('project'), ...kiloConfigPaths('global')].includes(resolvedPath)) {
    return null;
  }
  const base = pending?.content ?? existing;
  const before = base === null ? {} : parseJsoncObject(base);
  const { mcp, permission, instructions } = parseJsoncObject(newContent) ?? {};
  if (isRecord(mcp)) assertMcpMap(resolvedPath, before?.mcp, mcp);
  if (isRecord(mcp)) claimEntries(ledger, 'mcp', mcp, before ? 'merged' : 'left-alone');
  if (isRecord(permission)) {
    claimEntries(ledger, 'permission', permission, before ? 'merged' : 'left-alone');
  }
  if (base === null) return newContent;
  if (!before) return base;

  const draft = draftJsonc(base);
  if (isRecord(permission)) {
    overlayPermission(draft, before.permission, permission, ledger?.previous('permission'));
  }
  if (Array.isArray(instructions)) {
    overlayInstructions(draft, before.instructions, instructions.map(String));
  }
  if (isRecord(mcp)) {
    overlayMcp(draft, before.mcp, mcp, SERVER_FIELDS, ledger?.previous('mcp'));
  }
  return draft.text();
};

/** Old Kilo store is not generated; retain its co-owned cleanup protection. */
export const mergeKiloMcpJson: GeneratedOutputMerger = mcpServersJsonMerger(
  [KILO_CODE_MCP_FILE],
  CANONICAL_MCP_SERVER_KEYS,
);
