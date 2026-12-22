/**
 * Shared merge policy for every generated output.
 *
 * Targets whose output lands in a file the user also owns (a shared tool config)
 * declare `mergeGeneratedOutputContent` on their descriptor; the policy consults
 * it first and falls back to whole-file replacement when the descriptor declines
 * the path. Resolution is `getBuiltinTargetDefinition(id) ?? getDescriptor(id)`
 * so a registered plugin descriptor gets exactly the same treatment.
 */

import type { GenerateResult } from '../types.js';
import { getBuiltinTargetDefinition } from '../../targets/catalog/builtin-targets.js';
import { getDescriptor } from '../../targets/catalog/registry.js';
import type { OwnedEntriesByPath, OwnedEntryLedger } from './keyed-entry-ownership.js';
import { SETTINGS_JSON_PATHS, mergeSettingsJson } from './settings.js';

export type OutputContentMerger = (
  existing: string | null,
  pending: GenerateResult | undefined,
  newContent: string,
  resolvedPath: string,
  ledger?: OwnedEntryLedger,
) => string;

export interface OutputMergeOptions {
  readonly mergeContent?: OutputContentMerger;
  /** Entries earlier runs wrote into shared files; absent when nothing recorded them. */
  readonly previousOwned?: OwnedEntriesByPath;
}

/** The target's own merge of `resolvedPath`; null when it does not claim the path. */
export function mergeWithDescriptor(
  target: string,
  ...args: Parameters<OutputContentMerger>
): string | null {
  const descriptor = getBuiltinTargetDefinition(target) ?? getDescriptor(target);
  return descriptor?.mergeGeneratedOutputContent?.(...args) ?? null;
}

export function mergeOutputContent(
  target: string,
  existing: string | null,
  pending: GenerateResult | undefined,
  newContent: string,
  resolvedPath: string,
  ledger?: OwnedEntryLedger,
): string {
  const merged = mergeWithDescriptor(target, existing, pending, newContent, resolvedPath, ledger);
  if (merged !== null) return merged;
  const base = pending?.content ?? existing;
  return base !== null && SETTINGS_JSON_PATHS.includes(resolvedPath)
    ? mergeSettingsJson(base, newContent)
    : newContent;
}

/** Emission options binding the shared policy to one target. */
export function outputMergeOptions(
  target: string,
  previousOwned?: OwnedEntriesByPath,
): OutputMergeOptions {
  return {
    mergeContent: (...args) => mergeOutputContent(target, ...args),
    ...(previousOwned ? { previousOwned } : {}),
  };
}
