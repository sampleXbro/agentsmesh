/**
 * Entry-scoped merge for JSON config files that hold a map of MCP servers.
 *
 * Many targets write such a map into a file the tool itself also writes.
 * Each needs the same guarantees, so the rule lives here once:
 *
 *   - a server the user added stays: only a server the last run wrote (see
 *     keyed-entry-ownership.ts) is removed when canonical drops it;
 *   - within a server canonical lists, every key canonical cannot express
 *     (`cwd`, `disabled`, a `tools` allow-list, oauth wiring) is carried over from
 *     disk, and so is every top-level key of the file.
 */

import type { GeneratedOutputMerger } from '../../targets/catalog/target-descriptor.js';
import { preservedUnparsableBase } from './json-owned-keys.js';
import { claimEntries, mergeOwnedEntries, type OwnedEntryLedger } from './keyed-entry-ownership.js';

const DEFAULT_CONTAINER = 'mcpServers';

/**
 * The per-server keys canonical can express — exactly the fields of `McpServer`
 * (`src/core/mcp-types.ts`). Every target whose MCP file is keyed by
 * `mcpServers` owns this set and nothing else, so two targets writing the same
 * path can never disagree and trip `resolveOutputCollisions`. A target whose
 * serializer emits an extra field (Kimi Code's `transport`) appends to it.
 */
export const CANONICAL_MCP_SERVER_KEYS: readonly string[] = [
  'type',
  'command',
  'args',
  'env',
  'url',
  'headers',
  'description',
];

type Json = Record<string, unknown>;

function asObject(value: unknown): Json | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Json;
}

function parseJson(content: string): Json | null {
  try {
    return asObject(JSON.parse(content));
  } catch {
    return null;
  }
}

function serverObjects(root: Json | null, container: string): Json {
  const raw = asObject(root?.[container]);
  if (!raw) return {};
  const out: Json = {};
  for (const [name, value] of Object.entries(raw)) {
    const entry = asObject(value);
    if (entry) out[name] = entry;
  }
  return out;
}

export interface McpServersMergeOptions {
  /** Entries earlier runs wrote here. Without it no server is ever removed. */
  readonly ledger?: OwnedEntryLedger;
  /** The file is agentsmesh's own, so its server set is exactly canonical's. */
  readonly ownsServerSet?: boolean;
  /** Top-level key holding the servers; VS Code calls it `servers`. */
  readonly container?: string;
}

/**
 * Merge canonical's servers into `base`, keeping foreign top-level keys and
 * the per-server keys outside `ownedServerKeys`.
 *
 * @returns Merged JSON; the base verbatim when it is present but unparsable, or
 * when `newContent` has no server map; or `newContent` when there is no base.
 *
 * A base we cannot parse is a file we do not understand — MCP config files are
 * comment-legal in several tools — so it is preserved rather than replaced, the
 * same rule `preservedUnparsableBase` applies to every other JSON merger.
 */
export function mergeMcpServersJson(
  base: string | null,
  newContent: string,
  ownedServerKeys: readonly string[],
  { ledger, ownsServerSet = false, container = DEFAULT_CONTAINER }: McpServersMergeOptions = {},
): string {
  const incoming = parseJson(newContent);
  const next = serverObjects(incoming, container);
  const isManaged = incoming !== null && Object.hasOwn(incoming, container);
  const isUnparsable = base !== null && preservedUnparsableBase(base) !== null;
  if (isManaged) claimEntries(ledger, container, next, isUnparsable ? 'left-alone' : 'merged');
  if (base === null || base.trim() === '') return newContent;
  if (isUnparsable) return base;
  const baseRoot = parseJson(base) ?? {};
  if (!isManaged) return base;

  const current = asObject(baseRoot[container]) ?? {};
  const kept = ownsServerSet
    ? Object.fromEntries(Object.entries(current).filter(([name]) => Object.hasOwn(next, name)))
    : current;
  const merged = mergeOwnedEntries(kept, next, ledger?.previous(container), (before, after) => ({
    ...asObject(after),
    ...Object.fromEntries(
      Object.entries(asObject(before) ?? {}).filter(([key]) => !ownedServerKeys.includes(key)),
    ),
  }));
  return JSON.stringify({ ...baseRoot, [container]: merged }, null, 2);
}

/** Builds a `mergeGeneratedOutputContent` hook for `paths`. */
export function mcpServersJsonMerger(
  paths: readonly string[],
  ownedServerKeys: readonly string[],
  options: Omit<McpServersMergeOptions, 'ledger'> = {},
): GeneratedOutputMerger {
  return (existing, pending, newContent, resolvedPath, ledger) =>
    paths.includes(resolvedPath)
      ? mergeMcpServersJson(pending?.content ?? existing, newContent, ownedServerKeys, {
          ...options,
          ledger,
        })
      : null;
}
