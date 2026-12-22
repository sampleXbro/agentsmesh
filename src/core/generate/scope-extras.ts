/**
 * Emission of `projectScopeExtras` and `globalSupport.scopeExtras` results.
 *
 * scopeExtras is one of three emission paths in `generate`, and the only one
 * that used to push its results into the run untouched. A generator that builds
 * its content from canonical alone therefore replaced the user's own tool config
 * wholesale — the same defect that had already been fixed for `generateFeature`
 * and for the permissions/hooks/scoped-settings passes.
 *
 * So extras go through the same `emitMergedResult` step as every other output: a
 * generator that reads the file itself cannot know what an earlier pass in the
 * same run already wrote.
 *
 * A generator that merges internally stays correct because the policy is a
 * no-op unless the descriptor claims the path (or it is a `SETTINGS_JSON_PATHS`
 * file), and a descriptor that claims a path its own extras writes must make the
 * merge idempotent — see `tests/unit/core/generate/scope-extras-merge.test.ts`.
 */

import type { CanonicalFiles, GenerateResult } from '../types.js';
import { getBuiltinTargetDefinition } from '../../targets/catalog/builtin-targets.js';
import { withTargetRecallHooks } from '../../targets/catalog/recall-hook-targets.js';
import { getDescriptor } from '../../targets/catalog/registry.js';
import type { TargetLayoutScope } from '../../targets/catalog/target-descriptor.js';
import { emitMergedResult } from './emit-merged.js';
import type { OwnedEntriesByPath } from './keyed-entry-ownership.js';
import { outputMergeOptions } from './merge-policy.js';

/**
 * Fold one target's scopeExtras output into the run.
 *
 * @param results - Results collected so far; mutated in place
 * @param target - Target id, used when an extra omits `target` (plugin descriptors do)
 * @param extras - Raw scopeExtras output; paths are final, no layout rewrite applies
 * @param projectRoot - Root the paths are relative to
 * @param previousOwned - Entries earlier runs wrote into shared files
 */
export async function emitScopeExtras(
  results: GenerateResult[],
  target: string,
  extras: readonly GenerateResult[],
  projectRoot: string,
  previousOwned?: OwnedEntriesByPath,
): Promise<void> {
  for (const extra of extras) {
    const extraTarget = extra.target ?? target;
    if (extra.status === 'skipped') {
      results.push({ ...extra, target: extraTarget });
      continue;
    }
    const { path, content, notices, isCleanup } = extra;
    await emitMergedResult(
      results,
      {
        target: extraTarget,
        path,
        content,
        ...(notices ? { notices } : {}),
        ...(isCleanup ? { isCleanup } : {}),
      },
      projectRoot,
      outputMergeOptions(extraTarget, previousOwned),
    );
  }
}

/**
 * Run every target's extras hook for `scope`. In project scope a target's
 * `projectScopeExtras` replaces `globalSupport.scopeExtras`.
 */
export async function generateScopeExtras(
  results: GenerateResult[],
  targets: readonly string[],
  canonical: CanonicalFiles,
  projectRoot: string,
  scope: TargetLayoutScope,
  enabledFeatures: ReadonlySet<string>,
  previousOwned?: OwnedEntriesByPath,
): Promise<void> {
  for (const target of targets) {
    const descriptor = getBuiltinTargetDefinition(target) ?? getDescriptor(target);
    const scopeExtras =
      (scope === 'project' ? descriptor?.projectScopeExtras : undefined) ??
      descriptor?.globalSupport?.scopeExtras;
    if (!scopeExtras) continue;
    const extras = await scopeExtras(
      withTargetRecallHooks(canonical, target),
      projectRoot,
      scope,
      enabledFeatures,
    );
    await emitScopeExtras(results, target, extras, projectRoot, previousOwned);
  }
}
