/**
 * Self-describing target descriptor interface.
 *
 * A new target exports one TargetDescriptor from its index.ts.
 * The catalog imports it and adds it to BUILTIN_TARGETS — that
 * is the only central registration step.
 *
 * Designed for future plugin support: plugins will export a
 * TargetDescriptor that gets registered at runtime.
 */

import type { CanonicalFiles } from '../../core/types.js';
import type { TargetCapabilities, TargetGenerators } from './target.interface.js';
import type { TargetImporterDescriptor } from './import-descriptor.js';
import type { GeneratedOutputMerger } from './output-merger.js';
import type { NativeInstallSupport } from './target-descriptor-native-install.js';
import type { TargetLayout, TargetLayoutScope } from './target-descriptor-layout.js';
import type {
  HookOutputPostProcessor,
  ImportPathBuilder,
  RuleLinter,
  ScopeExtrasFn,
  TargetLintHooks,
} from './target-descriptor-hooks.js';

export { firstMerger, type GeneratedOutputMerger } from './output-merger.js';
export * from './target-descriptor-hooks.js';
export type * from './target-descriptor-layout.js';
export type * from './target-descriptor-native-install.js';

/** Single block for global-mode support (replaces scattered global* fields). */
export interface GlobalTargetSupport {
  readonly capabilities: TargetCapabilities;
  readonly detectionPaths: readonly string[];
  readonly layout: TargetLayout;
  readonly scopeExtras?: ScopeExtrasFn;
}

/** High-level category for grouping/filtering in docs and UI. */
export type TargetCategory = 'cli' | 'ide' | 'agent-platform';

/**
 * User-facing metadata for a target. Drives display names, docs, and links in
 * README/website, replacing hardcoded enumerations.
 */
export interface TargetMetadata {
  /** Human-readable display name, e.g. "Claude Code". */
  readonly displayName: string;
  /** High-level category for filtering. */
  readonly category: TargetCategory;
  /** Official tool homepage or canonical documentation URL. */
  readonly officialUrl: string;
  /** One-line description used in tool lists and tables. */
  readonly shortDescription: string;
}

/**
 * Full self-describing target descriptor.
 * Bundles everything needed to generate, import, lint, and detect a target.
 */
export interface TargetDescriptor {
  /**
   * Unique target identifier, e.g. 'claude-code'. The `string & {}` widening
   * keeps plugin ids assignable while still letting `BuiltinTargetId` literal
   * checks (`if (id === 'claude-code')`) get autocomplete + typo protection
   * in editor tooling. Runtime validation lives in
   * `target-descriptor.schema.ts` (`/^[a-z][a-z0-9-]*$/`).
   */
  readonly id: import('./target-ids.js').BuiltinTargetId | (string & {});
  /** User-facing metadata (display name, category, URL, description) */
  readonly metadata: TargetMetadata;
  /** Feature generators (rules, commands, agents, etc.) */
  readonly generators: TargetGenerators;
  /** Feature support levels */
  readonly capabilities: TargetCapabilities;
  /** Consolidated global-mode metadata. */
  readonly globalSupport?: GlobalTargetSupport;
  /** Message shown when import finds nothing for this target */
  readonly emptyImportMessage: string;
  /** Optional linter for canonical files */
  readonly lintRules: RuleLinter | null;
  /** Optional per-feature lint hooks */
  readonly lint?: TargetLintHooks;
  /** Project-scope target layout metadata */
  readonly project: TargetLayout;
  /**
   * Declares which embedded-capability features support user-configured conversion.
   * When the corresponding conversion is disabled in config, the feature generator is skipped.
   */
  readonly supportsConversion?: { readonly commands?: true; readonly agents?: true };
  /**
   * Optional descriptor-driven importer block. When present, the shared
   * `runDescriptorImport` orchestrator handles scan + map for each declared
   * feature (with scope variance expressed as data, eliminating
   * `if (scope === 'global')` branches in importer bodies). Targets with
   * irreducibly custom parsing keep `generators.importFrom` and may delegate
   * declarable parts of their flow to the runner.
   */
  readonly importer?: TargetImporterDescriptor;
  /** Import reference map builder */
  readonly buildImportPaths: ImportPathBuilder;
  /** Filesystem paths used to detect this target during `init` */
  readonly detectionPaths: readonly string[];
  /**
   * Declares which shared artifact paths this target owns or consumes.
   * Used by the reference rewriter to select the correct artifact map for shared outputs.
   * Example: codex-cli owns '.agents/skills/', copilot consumes it in global mode.
   */
  readonly sharedArtifacts?: { readonly [pathPrefix: string]: 'owner' | 'consumer' };
  /**
   * Descriptor-driven native-install inference data (extends.pick from native
   * files, `.mdc` dialect hints). Consumed by `src/install/native` and
   * `src/install/manual` so those modules carry no target-id literals.
   */
  readonly nativeInstall?: NativeInstallSupport;
  /**
   * Optional native settings sidecar (e.g. Gemini `.gemini/settings.json` when embedded features are on).
   *
   * `enabledFeatures` is the active feature set for this generate run. Emitters
   * MUST gate every settings key on its corresponding feature (mcpServers ->
   * `mcp`, hooks -> `hooks`, agents -> `agents`, permissions -> `permissions`,
   * ignore-derived keys -> `ignore`) so a disabled feature never leaks into the
   * sidecar.
   */
  readonly emitScopedSettings?: (
    canonical: CanonicalFiles,
    scope: TargetLayoutScope,
    enabledFeatures: ReadonlySet<string>,
  ) => readonly { readonly path: string; readonly content: string }[];
  /** Async project-only outputs that need the current files, including feature revocation. */
  readonly projectScopeExtras?: ScopeExtrasFn;
  /** Optional target-specific merge strategy for generated outputs. */
  readonly mergeGeneratedOutputContent?: GeneratedOutputMerger;
  /**
   * Canonical hook events whose command output this target feeds into the
   * model's context (per its official hook docs). Generate keeps the lessons
   * recall hook only on these events; user hooks are never filtered. `[]` means
   * hooks cannot inject context at all. Omit to keep every recall entry.
   */
  readonly hookContextEvents?: readonly string[];
  /**
   * Async post-pass for hook generator outputs (e.g. Copilot hook script assets under `.github/hooks/`).
   */
  readonly postProcessHookOutputs?: HookOutputPostProcessor;
  /**
   * Whether generated output includes the script files hook commands name. When
   * false, lint warns that they must already exist. Omitted: true if
   * `postProcessHookOutputs` is set.
   */
  readonly copiesHookScripts?: boolean;
  /**
   * When true, the target preserves manual-only activation semantics (e.g.
   * Cursor's `alwaysApply: false` without globs/description). Targets without
   * this flag get a lint warning when canonical rules have `trigger: 'manual'`.
   */
  readonly preservesManualActivation?: boolean;
  /**
   * When true, `agentsmesh init` excludes this target from the default bulk
   * starter scaffold. Used by codex-cli because its `AGENTS.md` index format
   * collides with other AGENTS.md-first targets when multiple targets are
   * scaffolded together. Explicit `--target codex-cli` still works.
   */
  readonly excludeFromStarterInit?: boolean;
  /**
   * When true, this target is part of the minimal set `agentsmesh init` enables
   * when it finds no evidence of any tool — neither config in the project nor
   * an install on the machine. Keep this list very small: it is the footprint a
   * brand-new project gets by default, and `--all-targets` remains one flag
   * away. A target opts in on its own descriptor so the set stays descriptor-
   * driven rather than a hardcoded list in the CLI.
   */
  readonly minimalInitDefault?: boolean;
  /**
   * Built-in default values for `commands_to_skills` / `agents_to_skills`
   * conversion projections. A `true` value enables conversion by default; an
   * explicit `false` disables it (still consults the user's per-target config
   * override before honoring this default). When the field is `undefined`,
   * `shouldConvert{Commands,Agents}ToSkills` falls back to the caller-supplied
   * `defaultEnabled` argument (used by plugin targets that haven't declared
   * a default).
   */
  readonly conversionDefaults?: {
    readonly commandsToSkills?: boolean;
    readonly agentsToSkills?: boolean;
  };
}
