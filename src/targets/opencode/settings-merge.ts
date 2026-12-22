/** Fold generated settings into the user's OpenCode config without losing its comments. */

import { z } from 'zod';
import { claimEntries } from '../../core/generate/keyed-entry-ownership.js';
import { draftJsonc } from '../../utils/text/jsonc-draft.js';
import { parseJsoncObject } from '../../utils/text/jsonc-object.js';
import type { GeneratedOutputMerger } from '../catalog/target-descriptor.js';
import { codeConfigPaths } from './config-format.js';
import {
  assertMcpMap,
  overlayInstructions,
  overlayMcp,
  overlayPermission,
} from './config-overlay.js';

// Generated V1 settings stay compatible. Existing V2 fields keep their shape.
const openCodeIncomingSchema = z
  .object({
    mcp: z.record(z.string(), z.unknown()).optional(),
    permission: z.record(z.string(), z.unknown()).optional(),
    instructions: z.array(z.string()).optional(),
  })
  .passthrough();

/**
 * Older versions wrote `description`, which the schema does not allow
 * (https://opencode.ai/config.json), so it is listed only to take it out again.
 */
const SERVER_FIELDS = ['type', 'command', 'url', 'headers', 'environment', 'description'];

export const mergeOpenCodeSettings: GeneratedOutputMerger = (
  existing,
  pending,
  newContent,
  resolvedPath,
  ledger,
) => {
  if (![...codeConfigPaths('project'), ...codeConfigPaths('global')].includes(resolvedPath)) {
    return null;
  }
  const base = pending?.content ?? existing;
  const previous = base === null ? {} : parseJsoncObject(base);
  const incoming = openCodeIncomingSchema.safeParse(parseJsoncObject(newContent));
  const { mcp, permission } = incoming.success ? incoming.data : {};
  assertMcpMap(resolvedPath, previous?.mcp, mcp);
  const canMerge = {
    mcp: previous !== null,
    // Native ordered permission policies are not an equivalent legacy map.
    // Never weaken or rewrite a user's V2 rules by inserting a V1 mirror.
    permission: previous !== null && !Array.isArray(previous.permissions),
  };
  if (mcp) claimEntries(ledger, 'mcp', mcp, canMerge.mcp ? 'merged' : 'left-alone');
  if (permission) {
    claimEntries(ledger, 'permission', permission, canMerge.permission ? 'merged' : 'left-alone');
  }
  if (base === null) return newContent;
  if (!previous || !incoming.success) return base;

  const draft = draftJsonc(base);
  if (mcp && canMerge.mcp) {
    overlayMcp(draft, previous.mcp, mcp, SERVER_FIELDS, ledger?.previous('mcp'));
  }
  if (permission && canMerge.permission) {
    overlayPermission(draft, previous.permission, permission, ledger?.previous('permission'));
  }
  if (incoming.data.instructions) {
    overlayInstructions(draft, previous.instructions, incoming.data.instructions);
  }
  return draft.text();
};
