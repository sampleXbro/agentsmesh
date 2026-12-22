/**
 * Remove the entries agentsmesh wrote into a shared file that canonical stopped
 * producing altogether: the last MCP server was deleted, or the feature is off.
 *
 * No generator runs for such a file (or for that part of it), so its merger never
 * gets to compare names. This pass calls it with the recorded containers emptied.
 */

import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { GenerateResult } from '../types.js';
import { readFileSafe } from '../../utils/filesystem/fs.js';
import { getTargetManagedOutputs } from '../../targets/catalog/builtin-targets.js';
import type { TargetLayoutScope } from '../../targets/catalog/target-descriptor.js';
import { emitMergedResult } from './emit-merged.js';
import { createOwnedEntryLedger, type OwnedEntriesByPath } from './keyed-entry-ownership.js';
import { mergeWithDescriptor } from './merge-policy.js';

function writersOf(
  path: string,
  results: readonly GenerateResult[],
  targets: readonly string[],
  scope: TargetLayoutScope,
): readonly string[] {
  const writers = results.filter((r) => r.path === path).map((r) => r.target);
  if (writers.length > 0) return writers;
  return targets
    .filter((t) => getTargetManagedOutputs(t, scope)?.coOwnedFiles?.includes(path) === true)
    .slice(0, 1);
}

async function isLink(path: string): Promise<boolean> {
  return lstat(path).then(
    (stat) => stat.isSymbolicLink(),
    () => false,
  );
}

export async function revokeOwnedEntries(
  results: GenerateResult[],
  targets: readonly string[],
  projectRoot: string,
  scope: TargetLayoutScope,
  previousOwned: OwnedEntriesByPath | undefined,
): Promise<void> {
  for (const [path, owned] of Object.entries(previousOwned ?? {})) {
    const here = results.filter((r) => r.path === path);
    if (here.some((r) => r.status === 'skipped')) continue;
    // A container some pass already merged in this run is up to date.
    const visited = new Set(here.flatMap((r) => Object.keys(r.ownedEntries ?? {})));
    const left = Object.keys(owned).filter((container) => !visited.has(container));
    if (left.length === 0) continue;
    const file = join(projectRoot, path);
    if (here.length === 0 && (await readFileSafe(file)) === null) continue;
    const writers = writersOf(path, results, targets, scope);
    if (here.length === 0 && writers.length > 0 && (await isLink(file))) {
      results.push({
        target: writers[0]!,
        path,
        content: '',
        status: 'skipped',
        skipReason: `${path} is a link, so agentsmesh did not remove its old entries from it.`,
      });
      continue;
    }

    const emptied = JSON.stringify(Object.fromEntries(left.map((container) => [container, {}])));
    for (const target of writers) {
      const output = { target, path, content: emptied, isCleanup: here.length === 0 };
      await emitMergedResult(results, output, projectRoot, {
        previousOwned,
        mergeContent: (existing, pending, newContent, resolvedPath, ledger) => {
          const own = createOwnedEntryLedger(owned);
          const merged = mergeWithDescriptor(
            target,
            existing,
            pending,
            newContent,
            resolvedPath,
            own,
          );
          const claimed = own.claimed() ?? {};
          // Without a claim the merger does not know the record, and may have
          // emptied the container for good; then the file stays as it is.
          if (merged === null || left.some((container) => claimed[container] === undefined)) {
            return pending?.content ?? existing ?? '';
          }
          for (const container of left) ledger?.claim(container, claimed[container] ?? []);
          return merged;
        },
      });
    }
  }
}
