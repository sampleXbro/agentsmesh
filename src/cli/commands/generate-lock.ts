/**
 * Lock-file writing helper for the generate command.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  buildChecksums,
  buildExtendChecksums,
  buildPackChecksums,
  readLock,
  writeLock,
} from '../../config/core/lock.js';
import { nextOwnedEntries } from '../../config/core/lock-owned-entries.js';
import {
  nextSkippedOutputs,
  type SkippedOutputMap,
} from '../../config/core/lock-skipped-outputs.js';
import { nextStaleTargets } from '../../config/core/lock-stale-targets.js';
import { getCacheDir } from '../../config/remote/remote-fetcher.js';
import { ensureCacheSymlink } from '../../utils/filesystem/fs.js';
import { logger } from '../../utils/output/logger.js';
import { getVersion } from '../version.js';
import type { OwnedEntriesByPath } from '../../core/generate/keyed-entry-ownership.js';
import type { ResolvedExtend } from '../../config/resolve/resolver.js';
import type { LockFile } from '../../core/types.js';

type LockSources = Pick<LockFile, 'checksums' | 'extends' | 'packs'>;
type LockContent = LockSources &
  Pick<LockFile, 'outputs' | 'staleTargets' | 'skippedOutputs' | 'ownedEntries'>;

/** What else a run records about its outputs, beside their checksums. */
export interface RunOutputRecord {
  /** Files the run refused to write. */
  skipped?: SkippedOutputMap;
  /** Files the run only took old entries out of. */
  cleaned?: readonly string[];
  /** Entries the run wrote into files the user owns too. */
  owned?: OwnedEntriesByPath;
}

function sameMap(
  a: Record<string, string> | undefined,
  b: Record<string, string> | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

function sameSources(previous: LockFile, next: LockSources): boolean {
  return (
    previous.conflicted !== true &&
    sameMap(previous.checksums, next.checksums) &&
    sameMap(previous.extends, next.extends) &&
    sameMap(previous.packs, next.packs)
  );
}

function sameContent(previous: LockFile, next: LockContent): boolean {
  return (
    sameSources(previous, next) &&
    sameMap(previous.outputs, next.outputs) &&
    (previous.staleTargets ?? []).join('\n') === (next.staleTargets ?? []).join('\n') &&
    isDeepStrictEqual(previous.skippedOutputs, next.skippedOutputs) &&
    isDeepStrictEqual(previous.ownedEntries, next.ownedEntries)
  );
}

/** A skipped or cleaned file no longer holds what the lock hashed, so its old hash must go. */
function withoutPaths(
  outputs: Record<string, string> | undefined,
  paths: readonly string[],
): Record<string, string> {
  return Object.fromEntries(Object.entries(outputs ?? {}).filter(([rel]) => !paths.includes(rel)));
}

/**
 * Write `.agentsmesh/.lock` when its content changed; returns whether it did.
 * `skippedTargets` are enabled targets a `--targets` run did not generate.
 */
export async function writeLockFile(
  context: { canonicalDir: string; configDir: string; rootBase: string },
  resolvedExtends: ResolvedExtend[],
  runOutputs: Record<string, string>,
  filtered: boolean,
  skippedTargets: readonly string[] = [],
  { skipped = {}, cleaned = [], owned = {} }: RunOutputRecord = {},
): Promise<boolean> {
  const previous = await readLock(context.canonicalDir);
  const sources: LockSources = {
    checksums: await buildChecksums(context.canonicalDir),
    extends: resolvedExtends.length > 0 ? await buildExtendChecksums(resolvedExtends) : {},
    packs: await buildPackChecksums(join(context.canonicalDir, 'packs')),
  };
  const staleTargets = nextStaleTargets(
    previous?.staleTargets,
    skippedTargets,
    previous === null || !sameSources(previous, sources),
  );
  // Full generate replaces the outputs map. A dropped target's entries go with
  // it, so the removed-output sweep must already have deleted or warned about
  // those files. Filtered generate merges per-path so untouched targets' entries
  // survive; it never prunes stale entries — an accepted limitation until the
  // next full run.
  const outputs = filtered
    ? {
        ...withoutPaths(previous?.outputs, [...Object.keys(skipped), ...cleaned]),
        ...runOutputs,
      }
    : runOutputs;
  const skippedOutputs = nextSkippedOutputs(
    previous?.skippedOutputs,
    skipped,
    skippedTargets,
    runOutputs,
  );
  const ownedEntries = nextOwnedEntries(previous?.ownedEntries, owned, (path) =>
    existsSync(join(context.rootBase, path)),
  );
  const content = {
    ...sources,
    outputs,
    ...(staleTargets ? { staleTargets } : {}),
    ...(skippedOutputs ? { skippedOutputs } : {}),
    ...(ownedEntries ? { ownedEntries } : {}),
  };
  // Time, user and version describe the last run that changed the content.
  // Rewriting them on a no-op run dirtied the git tree after every generate.
  const changed = previous === null || !sameContent(previous, content);
  if (changed) {
    await writeLock(context.canonicalDir, {
      generatedAt: new Date().toISOString(),
      generatedBy: process.env['USER'] ?? process.env['USERNAME'] ?? 'unknown',
      libVersion: getVersion(),
      ...content,
    });
  }
  try {
    await ensureCacheSymlink(getCacheDir(), join(context.configDir, '.agentsmeshcache'));
  } catch (err) {
    logger.warn(
      `Could not create .agentsmeshcache symlink: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return changed;
}
