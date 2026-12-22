/** Output layout types of a target descriptor: paths, managed files, output families. */

import type { CanonicalFiles, CanonicalRule } from '../../core/types.js';
import type { ValidatedConfig } from '../../config/core/schema.js';

/** Declared output families for reference rewriting and decoration (architecture P1-3). */
export interface TargetOutputFamily {
  readonly id: string;
  readonly kind: 'primary' | 'mirror' | 'additional';
  /** Match generated paths under this prefix (e.g. Copilot `.github/instructions/`). */
  readonly pathPrefix?: string;
  /** Explicit paths for additional root mirrors (Cursor, Gemini compat). */
  readonly explicitPaths?: readonly string[];
}

export interface ExtraRuleOutputContext {
  readonly refs: ReadonlyMap<string, string>;
  readonly scope: TargetLayoutScope;
}

export type ExtraRuleOutputResolver = (
  rule: CanonicalFiles['rules'][number],
  context: ExtraRuleOutputContext,
) => readonly string[];

/**
 * Path resolvers for the output reference map.
 * Each method returns a relative output path, or null to skip.
 *
 * Shared pre-checks (root rule handling, target filtering) remain
 * centralized in map-targets.ts — descriptors only handle the
 * target-specific path logic after those guards pass.
 */
export interface TargetPathResolvers {
  /**
   * Output path for a non-root, non-filtered rule, or `null` to suppress
   * generation. Targets whose capability `rules === 'none'` for a given
   * scope MUST return `null` so callers can drop the row rather than emit
   * to a fabricated directory path.
   */
  rulePath(slug: string, rule: CanonicalRule): string | null;
  /** Output path for a command. Null suppresses generation. */
  commandPath(name: string, config: ValidatedConfig): string | null;
  /** Output path for an agent. Null suppresses generation. */
  agentPath(name: string, config: ValidatedConfig): string | null;
}

export interface TargetManagedOutputs {
  /** Directories agentsmesh fills alone; every file inside is deletable. */
  dirs: readonly string[];
  /**
   * Files agentsmesh owns outright. A run that stops emitting one DELETES it,
   * which is how revocation works.
   */
  files: readonly string[];
  /**
   * Files agentsmesh writes into but the user owns too (a shared tool config
   * holding their model, auth or editor settings). NEVER deleted: a run that
   * stops emitting one just leaves it alone, and the descriptor's
   * `mergeGeneratedOutputContent` hook keeps the user's content on the runs
   * that do write it. A path belongs to exactly one of the two lists.
   */
  coOwnedFiles?: readonly string[];
  /**
   * Alternate instruction locations the primary root replaces (a pre-migration
   * `.claude/CLAUDE.md`, a nested `.kimi-code/AGENTS.md`). Evicted whenever a
   * run emits the primary root instruction, even without lock provenance, so
   * the tool never loads the same rules twice. Left alone otherwise.
   */
  supersededFiles?: readonly string[];
}

export interface TargetLayout {
  /** Primary root instruction artifact for this scope, if any. */
  readonly rootInstructionPath?: string;
  /** Output families for rewrite cache keys and root decoration (see `layout-outputs.ts`). */
  readonly outputFamilies?: readonly TargetOutputFamily[];
  /** Additional generated rule paths that share source ownership for reference rewriting. */
  readonly extraRuleOutputPaths?: ExtraRuleOutputResolver;
  /** Optional renderer for scope-specific primary root instruction content. */
  readonly renderPrimaryRootInstruction?: (canonical: CanonicalFiles) => string;
  /** Target-native skills directory for this scope, if any. */
  readonly skillDir?: string;
  /** Files/directories agentsmesh fully manages for stale cleanup. */
  readonly managedOutputs?: TargetManagedOutputs;
  /** Optional path rewriter for scope-specific generated outputs. Return null to skip emission. */
  readonly rewriteGeneratedPath?: (path: string) => string | null;
  /**
   * Optional mirror hook. Called after rewriteGeneratedPath resolves the primary path.
   * Returns an additional path to emit the same content to, or null to skip mirroring.
   */
  readonly mirrorGlobalPath?: (
    path: string,
    activeTargets: readonly string[],
  ) => string | readonly string[] | null;
  /** Path resolvers for this scope. */
  readonly paths: TargetPathResolvers;
}

export type TargetLayoutScope = 'project' | 'global';
