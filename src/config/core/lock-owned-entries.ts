/**
 * `owned_entries` in `.agentsmesh/.lock`: the MCP servers and permission keys
 * agentsmesh wrote into files the user owns too, by path and container. A later
 * run removes only these when canonical drops them. The key is absent when it
 * would be empty; without it nothing is removed from such a file.
 */

import type { GenerateResult } from '../../core/result-types.js';
import type {
  OwnedEntriesByPath,
  OwnedEntryNames,
} from '../../core/generate/keyed-entry-ownership.js';
import { isRecord } from '../../utils/types/guards.js';

function parseContainers(raw: unknown): OwnedEntryNames {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw)
      .filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]))
      .map(([container, names]) => [
        container,
        names.filter((name): name is string => typeof name === 'string'),
      ]),
  );
}

/** Sorted by path, without empty containers and paths; undefined when nothing is left. */
function compact(entries: Iterable<[string, OwnedEntryNames]>): OwnedEntriesByPath | undefined {
  const filled = [...entries]
    .map(([path, owned]): [string, OwnedEntryNames] => [
      path,
      Object.fromEntries(Object.entries(owned).filter(([, names]) => names.length > 0)),
    ])
    .filter(([, owned]) => Object.keys(owned).length > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return filled.length > 0 ? Object.fromEntries(filled) : undefined;
}

export function parseOwnedEntries(raw: unknown): OwnedEntriesByPath | undefined {
  if (!isRecord(raw)) return undefined;
  return compact(Object.entries(raw).map(([path, owned]) => [path, parseContainers(owned)]));
}

/** What this run claimed, by path. A path stays in the map when nothing of ours is left there. */
export function buildOwnedEntries(results: readonly GenerateResult[]): OwnedEntriesByPath {
  return Object.fromEntries(
    results.flatMap(
      (r): Array<[string, OwnedEntryNames]> =>
        r.ownedEntries ? [[r.path.replace(/\\/g, '/'), r.ownedEntries]] : [],
    ),
  );
}

/**
 * The record after a run. A file the run made no claim about keeps its old one
 * while it exists: its target was left out or removed, or the run refused to
 * write it, so our entries are still there.
 */
export function nextOwnedEntries(
  previous: OwnedEntriesByPath | undefined,
  claimed: OwnedEntriesByPath,
  fileExists: (path: string) => boolean,
): OwnedEntriesByPath | undefined {
  const carried = Object.entries(previous ?? {}).filter(
    ([path]) => !Object.hasOwn(claimed, path) && fileExists(path),
  );
  return compact([...carried, ...Object.entries(claimed)]);
}
