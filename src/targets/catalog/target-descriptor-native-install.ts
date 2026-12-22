/** Native-install types of a target descriptor (`extends.pick` inference). */

import type { ExtendPick } from '../../config/core/schema.js';

/**
 * How a native-install pick rule derives canonical entity names from the files
 * found under its directory.
 * - `basename`: recursively collect files ending in `suffix`; name = basename
 *   minus `suffix` (e.g. `.md`, `.mdc`).
 * - `skillDir`: skill tree — `{name}/SKILL.md` plus flat top-level `*.md`.
 * - `firstSegment`: the single segment after the rule prefix is the name
 *   (e.g. `.claude/skills/{name}/...`).
 */
export type NativePickStrategy =
  | { readonly kind: 'basename'; readonly suffix: string }
  | { readonly kind: 'skillDir' }
  | { readonly kind: 'firstSegment' };

/** Maps a native directory prefix to a canonical feature + name strategy. */
export interface NativePickRule {
  /** POSIX path prefix under the repo root; matches the dir or any subpath. */
  readonly prefix: string;
  /** Canonical feature the matched files contribute to. */
  readonly feature: 'commands' | 'rules' | 'agents' | 'skills';
  /** How to derive entity names from the matched directory. */
  readonly strategy: NativePickStrategy;
}

/** Frontmatter-dialect hint for `.mdc` flat-file target inference. */
export interface NativeDialectHint {
  /** Frontmatter key whose presence identifies this target. */
  readonly frontmatterKey: string;
}

/**
 * Descriptor-driven data for the install subsystem's native-path inference.
 * Replaces the per-target `if (target === '…')` ladders (arch §3.1): each
 * target declares its own pick paths / dialect hints instead.
 */
export interface NativeInstallSupport {
  /** Ordered pick-path rules; the first matching prefix wins. */
  readonly pickPaths?: readonly NativePickRule[];
  /**
   * Escape hatch for irreducibly custom inference (e.g. Gemini's `:`-namespaced
   * command names, Copilot's overlapping `.github/*` dirs). When present it
   * fully owns inference for this target and `pickPaths` is ignored.
   */
  readonly inferPick?: (repoRoot: string, posixPath: string) => Promise<ExtendPick>;
  /** Frontmatter-dialect hints for `.mdc` flat-file target inference. */
  readonly dialectHints?: readonly NativeDialectHint[];
}
