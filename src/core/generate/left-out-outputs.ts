/**
 * Files of the enabled targets a `--targets` run does not generate for. They stay on
 * disk, so what this run writes may link to them, exactly as after a full run.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readLock } from '../../config/core/lock.js';
import { getTargetLayout } from '../../targets/catalog/builtin-targets.js';
import type { TargetLayoutScope } from '../../targets/catalog/target-descriptor.js';
import { managedByTargets } from './removed-outputs.js';

export interface LeftOutOutputsArgs {
  projectRoot: string;
  scope: TargetLayoutScope;
  /** Every target in the config. */
  enabledTargets: readonly string[];
  /** The ones this run generates for. */
  selectedTargets: readonly string[];
}

/** Outputs of the other enabled targets, mirrors too, that the lock lists and the disk still has. */
export async function findLeftOutOutputs(args: LeftOutOutputsArgs): Promise<string[]> {
  const { projectRoot, scope, enabledTargets, selectedTargets } = args;
  const leftOut = enabledTargets.filter((target) => !selectedTargets.includes(target));
  if (leftOut.length === 0) return [];

  const lock = await readLock(join(projectRoot, '.agentsmesh'));
  const locked = Object.keys(lock?.outputs ?? {});
  const theirs = new Set<string>();
  for (const target of leftOut) {
    const layout = getTargetLayout(target, scope);
    for (const path of locked.filter(managedByTargets([target], scope))) {
      theirs.add(path);
      const mirrors = layout?.mirrorGlobalPath?.(path, enabledTargets) ?? [];
      for (const mirror of [mirrors].flat()) theirs.add(mirror);
    }
  }
  return locked.filter((path) => theirs.has(path) && existsSync(join(projectRoot, path)));
}
