/** How a target folds generated content into a file the user also owns. */

import type { GenerateResult } from '../../core/result-types.js';
import type { OwnedEntryLedger } from '../../core/generate/keyed-entry-ownership.js';

/**
 * Returns the merged file, or null when the target does not own `resolvedPath`.
 *
 * `ledger` names the map entries (MCP servers, permission keys) the last run
 * wrote. A merger that shares such a map with the user claims the names it
 * generates and removes only names the ledger lists. When canonical stops
 * producing the file, the merger is called once more with `{}` as `newContent`.
 */
export type GeneratedOutputMerger = (
  existing: string | null,
  pending: GenerateResult | undefined,
  newContent: string,
  resolvedPath: string,
  ledger?: OwnedEntryLedger,
) => string | null;

/**
 * Chain key-scoped mergers: the first that claims `resolvedPath` wins, else the
 * output falls through to the default whole-file policy. Every multi-file target
 * composes its mergers this way.
 */
export function firstMerger(mergers: readonly GeneratedOutputMerger[]): GeneratedOutputMerger {
  return (existing, pending, newContent, resolvedPath, ledger) => {
    for (const merge of mergers) {
      const merged = merge(existing, pending, newContent, resolvedPath, ledger);
      if (merged !== null && merged !== undefined) return merged;
    }
    return null;
  };
}
