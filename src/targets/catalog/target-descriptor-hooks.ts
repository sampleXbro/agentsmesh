/** Function types a target descriptor can plug into generate, import and lint. */

import type { CanonicalFiles, GenerateResult, LintDiagnostic } from '../../core/types.js';
import type { TargetLayoutScope } from './target-descriptor-layout.js';

/** Scope extras hook (e.g. Claude Code global output-styles). */
export type ScopeExtrasFn = (
  canonical: CanonicalFiles,
  projectRoot: string,
  scope: TargetLayoutScope,
  enabledFeatures: ReadonlySet<string>,
) => Promise<GenerateResult[]>;

/** Emitter for one global-only surface, run only when scope is `global`. */
export type GlobalEmitter = (
  canonical: CanonicalFiles,
  projectRoot: string,
  enabledFeatures: ReadonlySet<string>,
) => Promise<GenerateResult[]>;

/**
 * Build a `scopeExtras` that runs `emitters` only in global scope. Targets whose
 * extra surfaces have no project-tier equivalent gate the scope here, once, so
 * no emitter can leak into project scope.
 */
export function globalOnly(...emitters: readonly GlobalEmitter[]): ScopeExtrasFn {
  return async (canonical, projectRoot, scope, enabledFeatures) => {
    if (scope !== 'global') return [];
    const results: GenerateResult[] = [];
    for (const emit of emitters) {
      results.push(...(await emit(canonical, projectRoot, enabledFeatures)));
    }
    return results;
  };
}

/**
 * Async post-pass over the hook generator outputs. `skipReason` reports a file left
 * unwritten; `isCleanup` marks one that only loses old entries (see `GenerateResult`).
 */
export type HookOutputPostProcessor = (
  projectRoot: string,
  canonical: CanonicalFiles,
  outputs: readonly { readonly path: string; readonly content: string }[],
  scope: TargetLayoutScope,
) => Promise<
  readonly {
    readonly path: string;
    readonly content: string;
    readonly skipReason?: string;
    readonly isCleanup?: boolean;
  }[]
>;

/** Import-path builder: populates refs with (target path -> canonical path) mappings. */
export type ImportPathBuilder = (
  refs: Map<string, string>,
  projectRoot: string,
  scope?: TargetLayoutScope,
) => Promise<void>;

/** Rule linter function signature. */
export type RuleLinter = (
  canonical: CanonicalFiles,
  projectRoot: string,
  projectFiles: string[],
  options?: { scope?: TargetLayoutScope },
) => LintDiagnostic[];

/** Feature-specific lint hook signature. */
export type FeatureLinter = (canonical: CanonicalFiles, options?: unknown) => LintDiagnostic[];

/** Optional per-feature lint hooks for target-specific validation. */
export interface TargetLintHooks {
  readonly commands?: FeatureLinter;
  readonly mcp?: FeatureLinter;
  readonly permissions?: FeatureLinter;
  readonly hooks?: FeatureLinter;
  readonly ignore?: FeatureLinter;
  readonly settings?: FeatureLinter;
}
