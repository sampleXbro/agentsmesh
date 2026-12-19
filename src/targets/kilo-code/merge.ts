/** Update only the Kilo-owned settings paths, without erasing JSONC comments. */
import { isDeepStrictEqual } from 'node:util';
import { applyEdits, modify } from 'jsonc-parser';
import type { GeneratedOutputMerger } from '../catalog/target-descriptor.js';
import { isRecord } from '../../utils/types/guards.js';
import {
  CANONICAL_MCP_SERVER_KEYS,
  mcpServersJsonMerger,
} from '../../core/generate/mcp-servers-merge.js';
import { parseKiloConfig } from './mcp-format.js';
import { KILO_CODE_MCP_FILE, KILO_CONFIG_FILE, KILO_GLOBAL_CONFIG_FILE } from './constants.js';

const FORMATTING = { formattingOptions: { insertSpaces: true, tabSize: 2 } };
const CANONICAL_KEYS = ['type', 'command', 'environment', 'url', 'headers'] as const;

export const mergeKiloConfig: GeneratedOutputMerger = (
  existing,
  pending,
  newContent,
  resolvedPath,
) => {
  if (resolvedPath !== KILO_CONFIG_FILE && resolvedPath !== KILO_GLOBAL_CONFIG_FILE) return null;
  const initial = pending?.content ?? existing;
  if (initial === null) return newContent;
  const old = parseKiloConfig(initial);
  const overlay = parseKiloConfig(newContent);
  if (!old || !overlay) return initial;
  let output = initial;
  function set(path: string[], value: unknown, previous: unknown): void {
    if (!isDeepStrictEqual(value, previous)) {
      output = applyEdits(output, modify(output, path, value, FORMATTING));
    }
  }

  for (const key of ['permission', 'instructions']) {
    if (overlay[key] !== undefined) set([key], overlay[key], old[key]);
  }

  if (isRecord(overlay.mcp) && (old.mcp === undefined || isRecord(old.mcp))) {
    const current = isRecord(old.mcp) ? old.mcp : {};
    for (const [name, server] of Object.entries(overlay.mcp)) {
      if (!name || name === '__proto__' || name === 'constructor' || name === 'prototype') continue;
      if (!isRecord(server)) continue;
      const previous = current[name];
      if (!isRecord(previous)) {
        // Other native fields (including enabled:false) remain user-owned.
        set(['mcp', name], server, previous);
        continue;
      }
      for (const key of CANONICAL_KEYS) set(['mcp', name, key], server[key], previous[key]);
      if ('oauth' in previous && (previous.type !== server.type || previous.url !== server.url)) {
        // Never carry old OAuth credentials to a different endpoint.
        set(['mcp', name, 'oauth'], undefined, previous.oauth);
      }
    }
  }
  return output;
};

/** Old Kilo store is not generated; retain its co-owned cleanup protection. */
export const mergeKiloMcpJson: GeneratedOutputMerger = mcpServersJsonMerger(
  [KILO_CODE_MCP_FILE],
  CANONICAL_MCP_SERVER_KEYS,
);
