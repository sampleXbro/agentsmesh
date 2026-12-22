/**
 * Recovering what a conflicted `.agentsmesh/.lock` records about generated files.
 *
 * `outputs` is the provenance the directory sweep gates on: a discovered file is
 * deletable only when the previous lock says agentsmesh wrote it. A full generate
 * REPLACES the map with what that run emitted, so a path a merge drops is missing
 * for ever. `owned_entries` is the same for entries of shared files, and without
 * `skipped_outputs` and `stale_targets` a failing `check` would turn green.
 *
 * Both conflict sides are unioned. The maps record only what agentsmesh wrote, so
 * widening them can never make foreign data deletable.
 */

import { parse as parseYaml } from 'yaml';
import { parseOwnedEntries } from '../config/core/lock-owned-entries.js';
import { parseSkippedOutputs } from '../config/core/lock-skipped-outputs.js';
import { parseStaleTargets } from '../config/core/lock-stale-targets.js';
import { isRecord } from '../utils/types/guards.js';
import type { LockFile } from './types.js';
import { unionOwnedEntries } from './generate/keyed-entry-ownership.js';

const OURS_START = '<<<<<<<';
/** `diff3` and `zdiff3` also show the common ancestor, which belongs to neither side. */
const BASE_START = '|||||||';
const SEPARATOR = '=======';
const THEIRS_END = '>>>>>>>';

/**
 * Reconstruct the two full documents a conflicted file represents by keeping the
 * shared lines and one side of every conflicted region.
 */
function conflictSides(content: string): [string, string] {
  const ours: string[] = [];
  const theirs: string[] = [];
  let side: 'both' | 'ours' | 'base' | 'theirs' = 'both';

  for (const line of content.split('\n')) {
    if (line.startsWith(OURS_START)) {
      side = 'ours';
      continue;
    }
    if (side === 'ours' && line.startsWith(BASE_START)) {
      side = 'base';
      continue;
    }
    if ((side === 'ours' || side === 'base') && line.startsWith(SEPARATOR)) {
      side = 'theirs';
      continue;
    }
    if (line.startsWith(THEIRS_END)) {
      side = 'both';
      continue;
    }
    if (side === 'both' || side === 'ours') ours.push(line);
    if (side === 'both' || side === 'theirs') theirs.push(line);
  }
  return [ours.join('\n'), theirs.join('\n')];
}

type LockRecords = Pick<LockFile, 'outputs' | 'staleTargets' | 'skippedOutputs' | 'ownedEntries'>;

function outputsOf(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

/** A side that is not valid YAML says nothing; the other one still counts. */
function recordsOf(document: string): Required<LockRecords> {
  let raw: unknown;
  try {
    raw = parseYaml(document);
  } catch {
    raw = undefined;
  }
  const lock = isRecord(raw) ? raw : {};
  return {
    outputs: outputsOf(lock.outputs),
    staleTargets: parseStaleTargets(lock.stale_targets) ?? [],
    skippedOutputs: parseSkippedOutputs(lock.skipped_outputs) ?? {},
    ownedEntries: parseOwnedEntries(lock.owned_entries) ?? {},
  };
}

/** Neither side's checksums describe the merged sources, so the result has none. */
export function recoverConflictedLock(conflictedContent: string): LockFile {
  return {
    generatedAt: '',
    generatedBy: '',
    libVersion: '',
    checksums: {},
    extends: {},
    packs: {},
    ...mergeConflictedRecords(conflictedContent),
    conflicted: true,
  };
}

/**
 * The union of both sides; ours wins for the same path. A key neither side carries
 * is left out: an old-format lock stays old-format rather than gaining an empty
 * map, which `readLock` distinguishes and `check` relies on.
 */
export function mergeConflictedRecords(conflictedContent: string): LockRecords {
  const [ours, theirs] = conflictSides(conflictedContent).map(recordsOf) as [
    Required<LockRecords>,
    Required<LockRecords>,
  ];
  const outputs = { ...theirs.outputs, ...ours.outputs };
  const staleTargets = [...new Set([...ours.staleTargets, ...theirs.staleTargets])].sort();
  const skippedOutputs = { ...theirs.skippedOutputs, ...ours.skippedOutputs };
  const ownedPaths = Object.keys({ ...theirs.ownedEntries, ...ours.ownedEntries }).sort();
  const ownedEntries = Object.fromEntries(
    ownedPaths.map((path) => [
      path,
      unionOwnedEntries(ours.ownedEntries[path], theirs.ownedEntries[path]) ?? {},
    ]),
  );
  return {
    ...(Object.keys(outputs).length > 0 ? { outputs } : {}),
    ...(staleTargets.length > 0 ? { staleTargets } : {}),
    ...(Object.keys(skippedOutputs).length > 0 ? { skippedOutputs } : {}),
    ...(ownedPaths.length > 0 ? { ownedEntries } : {}),
  };
}
