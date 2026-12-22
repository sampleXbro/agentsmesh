import type { SkippedSettings } from '../canonical/load/unmanaged-settings.js';
import type { KeptOutput } from '../core/generate/removed-outputs.js';
import type { GenerateResult } from '../core/result-types.js';

/** An output the run did not write. The canonical content is not installed there. */
export interface SkippedOutput {
  path: string;
  target: string;
  reason: string;
}

/** Something to know about an output that was written. */
export interface OutputNotice {
  path: string;
  target: string;
  message: string;
}

export interface GenerateData {
  scope: 'project' | 'global';
  mode: 'generate' | 'check' | 'dry-run';
  files: Array<{ path: string; target: string; status: 'created' | 'updated' | 'unchanged' }>;
  summary: { created: number; updated: number; unchanged: number };
  /**
   * Why zero files were produced, when known. `no-global-support` means every
   * active target lacks a global layout (e.g. cloud-only jules/replit-agent in
   * `--global`); the renderer surfaces that instead of the misleading default
   * "no root rule / rules feature disabled" cause. Absent when files exist or
   * the cause is the default one.
   */
  emptyReason?: 'no-global-support';
  /**
   * Generated files that nothing produces any more because their target left
   * `targets:`, or the run produced nothing. A run removed them; `--dry-run`
   * lists what it would remove; `--check` counts them as drift. Absent when none.
   */
  removed?: string[];
  /**
   * Files of such a target that were left in place: edited since agentsmesh
   * wrote them, or a tool config the user shares. Absent when none.
   */
  kept?: KeptOutput[];
  /** Outputs the run refused to write; `--check` counts them as drift. Absent when none. */
  skipped?: SkippedOutput[];
  /** Messages about written outputs; never drift. Absent when none. */
  notices?: OutputNotice[];
  /** Pack and extends settings the user's own files do not manage; absent when none. */
  skippedSettings?: SkippedSettings[];
}

/** The `removed` and `kept` fields of a result; both are left out when empty. */
export function removalFields(
  removed: readonly string[],
  kept: readonly KeptOutput[],
): Pick<GenerateData, 'removed' | 'kept'> {
  return {
    ...(removed.length > 0 ? { removed: [...removed] } : {}),
    ...(kept.length > 0 ? { kept: [...kept] } : {}),
  };
}

function toPosix(path: string): string {
  return path.replaceAll('\\', '/');
}

/** The `skipped` and `notices` fields of a result; both are left out when empty. */
export function skippedFields(
  results: readonly GenerateResult[],
): Pick<GenerateData, 'skipped' | 'notices'> {
  const skipped = results
    .filter((r) => r.status === 'skipped')
    .map((r) => ({ path: toPosix(r.path), target: r.target, reason: r.skipReason ?? '' }));
  const notices = results.flatMap((r) =>
    (r.notices ?? []).map((message) => ({ path: toPosix(r.path), target: r.target, message })),
  );
  return {
    ...(skipped.length > 0 ? { skipped } : {}),
    ...(notices.length > 0 ? { notices } : {}),
  };
}
